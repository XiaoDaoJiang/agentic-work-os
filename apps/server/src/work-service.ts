import { validMaterialName, maxMaterialCount, maxMaterialBytes } from './work-contract.js';
import { ApiError, type Run, type Task } from './contracts.js';
import type { MockExecutor } from './mock-executor.js';
import type { RealExecutor } from './real-executor.js';
import type { Store } from './store.js';
import type {
  WorkAction,
  WorkAttempt,
  WorkChange,
  WorkContext,
  WorkDetail,
  WorkExample,
  WorkInput,
  WorkList,
  WorkOutput,
  WorkResult,
  WorkStep,
  WorkSummary,
} from './work-contract.js';
import {
  attemptState,
  blocksStart,
  inspectAttempt,
  nextRequirements,
  readableResult,
  revisionSource,
  targetConflict,
} from './work-domain.js';
import {
  WorkStore,
  type WorkRequest,
  type WorkRun,
  type WorkRunSummary,
  type WorkTask,
} from './work-store.js';

export interface WorkOptions {
  canRun: () => boolean;
  canReview?: (run: Run) => boolean;
  examples: WorkExample[];
  demoResult: (original: string, revisions: string[], exampleId?: string) => WorkResult;
  demoSteps: (exampleId?: string) => string[];
}

const actionNames: readonly WorkAction[] = [
  'cancel',
  'revise',
  'accept',
  'reject',
  'archive',
  'restore',
  'cleanup',
  'download',
];
const requestPattern = /^[A-Za-z0-9_-]{8,100}$/;
const packagePattern = /^[a-f0-9]{64}$/;
const graphemes = new Intl.Segmenter();
const invalid = (message: string) => new ApiError(400, 'INVALID_INPUT', message);
const missing = () => new ApiError(404, 'NOT_FOUND', '工作或这次尝试不存在');
const unavailable = () =>
  new ApiError(409, 'WORK_ACTION_UNAVAILABLE', '当前无法进行此操作，请刷新后查看可用操作');
const disabled = () => new ApiError(403, 'CAPABILITY_DISABLED', '当前本机配置未开放真实执行和交付');
type WorkRecord = { task: WorkTask; runs: WorkRun[]; latest: WorkRun; run: WorkRun };
type WorkView = WorkOutput & {
  run: Run;
  attempt: WorkAttempt;
  lock: ReturnType<Store['resourceLock']>;
  realAccess: boolean;
  actions: WorkAction[];
};

function fields(raw: unknown, allowed: string[]) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('请提交工作请求');
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw invalid('请求包含不支持的字段');
  return value;
}

function instruction(raw: unknown) {
  if (typeof raw !== 'string' || raw.includes('\0')) throw invalid('请输入要完成的工作');
  const value = raw.trim();
  if (!value || value.length > 4000) throw invalid('要求需要 1–4000 个字符');
  return value;
}

function readMaterials(value: unknown) {
  if (value === undefined) return {};
  if (!Array.isArray(value) || value.length > maxMaterialCount) throw invalid('每次最多添加 8 份材料。');
  if (!value.length) return {};
  const names = new Set<string>();
  let bytes = 0;
  const materials = value.map((file) => {
    const { name, mimeType, base64 } = fields(file, ['name', 'mimeType', 'base64']);
    if (typeof name !== 'string' || !validMaterialName(name))
      throw invalid('材料名称或格式不支持，请更换文件。');
    const key = name.normalize().toLowerCase();
    if (names.has(key)) throw invalid('材料名称重复，请先重命名。');
    names.add(key);
    if (typeof mimeType !== 'string' || mimeType.length > 128 || typeof base64 !== 'string')
      throw invalid('材料内容不完整。');
    const content = Buffer.from(base64, 'base64');
    bytes += content.length;
    if (bytes > maxMaterialBytes) throw invalid('材料总量不能超过 8 MiB。');
    if (content.toString('base64') !== base64) throw invalid('材料内容不完整，请重新选择文件。');
    return { name, mimeType, base64 };
  });
  return { materials };
}

function summaryTitle(goal: string) {
  const title = goal.replace(/\s+/g, ' ');
  const limit = 80;
  if (title.length <= limit) return title;
  const suffixLength = 27;
  const segments = graphemes.segment(title);
  const head = segments.containing(limit - suffixLength - 1);
  const tail = segments.containing(title.length - suffixLength - 1);
  return title.slice(0, head.index) + '…' + title.slice(tail.index + tail.segment.length);
}

type ListEntry = { task: WorkTask; work: WorkSummary };

function distinguishTitles(group: ListEntry[]) {
  if (group.length < 2) return;
  group.sort(
    (a, b) => a.task.created_at.localeCompare(b.task.created_at) || a.work.id.localeCompare(b.work.id),
  );
  const goals = group.map(({ task }) => task.goal.replace(/\s+/g, ' ').normalize());
  const first = goals[0] ?? '';
  let offset = 0;
  while (offset < first.length && goals.every((goal) => goal[offset] === first[offset])) offset++;

  const hints = goals.map((goal) => {
    if (offset >= goal.length) return '';
    const segments = graphemes.segment(goal);
    const start = segments.containing(offset).index;
    if (start + 10 >= goal.length) return goal.slice(start);
    return goal.slice(start, segments.containing(start + 10).index) + '…';
  });
  const numbered = new Set(hints).size !== group.length;
  group.forEach(({ work }, index) => {
    const number = numbered || !hints[index] ? `同名第 ${index + 1} 项` : '';
    work.distinction = [hints[index], number].filter(Boolean).join(' · ');
  });
}

function requestId(raw: unknown) {
  if (typeof raw !== 'string' || !requestPattern.test(raw)) throw invalid('需要 8–100 位请求 ID');
  return raw;
}

function requirementsText(text: unknown) {
  if (typeof text !== 'string' || text.includes('\0') || text.length > 4000)
    throw invalid('沿用的要求最多 4000 字，请精简后再提交。');
  return text.trim();
}

function parseRevision(value: Record<string, unknown>) {
  const { sourceRunId, requirements, once } = value;
  if (sourceRunId !== undefined && (typeof sourceRunId !== 'string' || !requestPattern.test(sourceRunId)))
    throw invalid('请选择有效的起始版本。');
  if (once !== undefined && once !== true) throw invalid('仅本次使用的选项无效。');
  return {
    instruction: instruction(value.instruction),
    ...readMaterials(value.materials),
    ...(sourceRunId ? { sourceRunId } : {}),
    ...(requirements !== undefined ? { requirements: requirementsText(requirements) } : {}),
    ...(once ? { once: true as const } : {}),
  };
}

function parseChange(action: WorkAction, raw: unknown): WorkChange {
  const value = fields(raw, [
    'runId',
    'requestId',
    'packageHash',
    ...(action === 'revise' ? ['instruction', 'materials', 'sourceRunId', 'requirements', 'once'] : []),
  ]);
  if (typeof value.runId !== 'string' || !requestPattern.test(value.runId)) throw invalid('请选择工作尝试');
  if (
    value.packageHash !== null &&
    (typeof value.packageHash !== 'string' || !packagePattern.test(value.packageHash))
  ) {
    throw invalid('结果版本不合法，请刷新后重试');
  }
  return {
    runId: value.runId,
    requestId: requestId(value.requestId),
    packageHash: value.packageHash,
    ...(action === 'revise' ? parseRevision(value) : {}),
  };
}

export class WorkService {
  private readonly records: WorkStore;
  private pending?: { requestId: string; key: string; response: Promise<WorkDetail | WorkResult> };

  constructor(
    private readonly store: Store,
    private readonly mock: Pick<MockExecutor, 'assertHealthy' | 'start' | 'cancel'>,
    private readonly real: Pick<RealExecutor, 'inspectWork' | 'start' | 'cancel' | 'delivery' | 'review'>,
    private readonly options: WorkOptions,
  ) {
    this.records = new WorkStore(store);
  }

  matchingGoals(query: string) {
    const words = [...new Set(query.normalize().toLowerCase().split(/\s+/).filter(Boolean))];
    const matches: Record<string, string[]> = {};
    if (!words.length) return matches;
    for (const row of this.records.goals()) {
      const goal = String(row.goal).normalize().toLowerCase();
      const found = words.filter((word) => goal.includes(word));
      if (found.length) matches[String(row.id)] = found;
    }
    return matches;
  }

  list(): WorkList {
    const { busy, activeWorkId } = this.store.activity();
    const latestByTask = this.records.latestByTask();
    const titles = new Map<string, ListEntry[]>();
    const works = this.records.tasks().flatMap((task) => {
      const latest = latestByTask.get(task.id);
      if (!latest) return [];
      const work = this.summary(task, latest);
      const title = work.title.normalize();
      const group = titles.get(title) ?? [];
      group.push({ task, work });
      titles.set(title, group);
      return [work];
    });
    for (const group of titles.values()) distinguishTitles(group);
    works.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    return {
      works,
      examples: this.options.examples,
      busy,
      activeWorkId: activeWorkId && works.some((work) => work.id === activeWorkId) ? activeWorkId : null,
    };
  }

  async detail(id: string, runId?: string): Promise<WorkDetail> {
    const work = this.load(id, runId);
    const { run, latest } = work;
    const view = this.view(work);
    const { attempt, result, pkg, lock, realAccess } = view;
    let notice: string | null = null;
    if (lock && (run.state !== 'running' || lock.run_id !== run.id)) {
      notice = '本机资源仍被锁定。已有结果可以查看，等待资源检查后再继续。';
    } else if (run.execution_mode === 'real' && run.state !== 'running' && !realAccess) {
      notice = '这次工作使用的本机配置已变化。你仍可查看历史，暂时无法操作这份成果。';
    } else if (run.terminal_reason === 'work_result_missing') {
      notice = '没有收到正文或文件，请换个说法后重试。';
    } else if (['ready', 'accepted', 'rejected', 'retained'].includes(attempt.state) && !result) {
      notice = '本次成果暂时无法读取，请保留记录并检查本机成果。';
    } else if (run.state === 'waiting_review') {
      notice =
        view.check === 'changed'
          ? '检查期间文件发生变化。请退回这次结果或继续修改。'
          : view.check !== 'passed'
            ? '文件检查未通过。请仔细核对成果后再决定。'
            : '请先验收、继续修改或退回这次成果，再开始其他工作。';
    } else if (run.state === 'failed') {
      notice =
        run.terminal_reason === 'agent_timeout'
          ? '本次处理超过了时间限制。可以把任务拆小，继续修改。'
          : '这次未能完成。请检查本机 Codex 的连接和登录状态，或调整要求后再试。';
    }
    return {
      work: this.summary(work.task, latest),
      ...(view.actions.includes('revise')
        ? { nextRequirements: nextRequirements(work.task.goal, run.input_snapshot.task.work!) }
        : {}),
      history: work.runs.map((item) => (item === run ? attempt : this.attempt(item))),
      current: attempt,
      progress: view.progress,
      result,
      actions: view.actions,
      notice,
      packageHash: pkg?.sha256 ?? null,
    };
  }

  async create(raw: unknown): Promise<WorkDetail> {
    const value = fields(raw, ['mode', 'instruction', 'requestId', 'exampleId', 'materials']);
    if (value.mode !== 'demo' && value.mode !== 'codex') throw invalid('请选择一种运行模式');
    if (value.exampleId !== undefined && typeof value.exampleId !== 'string') throw invalid('示例不合法');
    const text = instruction(value.instruction);
    const example = this.options.examples.find(
      (item) => item.id === value.exampleId && item.instruction.trim() === text,
    );
    const input: WorkInput = {
      mode: value.mode,
      instruction: text,
      requestId: requestId(value.requestId),
      ...(example ? { exampleId: example.id } : {}),
      ...readMaterials(value.materials),
    };
    if (input.materials && input.mode === 'demo')
      throw invalid('演示不能读取材料，请移除材料或选择本机 Codex。');
    const payload = JSON.stringify(input);
    return this.exclusive(input.requestId, payload, async () => {
      let request = this.previous(input.requestId, null, 'create', payload);
      if (request) {
        const replay = this.records.replayRun(request);
        if (replay) return this.detail(request.task_id, replay);
      }
      this.assertStart(input.mode);
      if (!request) {
        const { requestId, materials: _materials, ...work } = input;
        request = this.records.create(requestId, work, payload);
      }
      const started = await this.start(this.store.getTask(request.task_id), request);
      return this.detail(started.task_id, started.id);
    });
  }

  async change(id: string, actionName: string, raw: unknown): Promise<WorkDetail | WorkResult> {
    const action = actionNames.find((item) => item === actionName);
    if (!action) throw missing();
    const input = parseChange(action, raw);
    const payload = JSON.stringify(input);
    return this.exclusive(input.requestId, JSON.stringify([id, action, payload]), async () => {
      let request = this.previous(input.requestId, id, action, payload);
      const work = this.load(id, input.runId);
      if (input.materials && work.task.work.mode === 'demo') throw invalid('演示不能读取材料，请移除材料。');
      const { run } = work;
      const replay = request && this.records.replayRun(request);
      if (replay) return this.detail(id, replay);
      if (request?.completed_at && action !== 'download') return this.detail(id, run.id);
      const view = this.view(work);
      const conflict = targetConflict(action, input, work.latest.id, view.pkg?.sha256 ?? null);
      if (conflict === 'STALE_WORK_ATTEMPT')
        throw new ApiError(409, conflict, '工作已有更新的尝试，请打开最新版继续');
      if (conflict) throw new ApiError(409, conflict, '成果版本已变化，请刷新后重试');
      if (
        request &&
        (action === 'accept' || action === 'reject') &&
        this.store.getReviewDecision(run.id)?.request_id === request.operation_id
      ) {
        this.records.complete(request);
        return this.detail(id, run.id);
      }
      if (action === 'revise')
        this.assertStart(work.task.work.mode, run.state === 'waiting_review' ? run.id : undefined);
      if (!view.actions.includes(action)) throw unavailable();
      if (action === 'revise') {
        const parentRunId = revisionSource(this.recent(work.runs, view.result, input.sourceRunId));
        if (input.sourceRunId && !parentRunId) throw invalid('所选版本的成果不可用，请重新选择。');
        const requirements =
          input.requirements ??
          requirementsText(nextRequirements(work.task.goal, run.input_snapshot.task.work!));
        request ??= this.records.addRequest(input.requestId, id, action, run.id, payload);
        const { mode, exampleId } = work.task.work;
        if (run.state === 'waiting_review') {
          await this.review(view, request, 'revise', input.instruction!);
          this.assertStart(mode);
        }
        const task = this.records.revise(work.task, {
          mode,
          instruction: input.instruction!,
          ...(requirements ? { requirements } : {}),
          ...(input.once ? { once: input.once } : {}),
          ...(exampleId ? { exampleId } : {}),
          ...(parentRunId ? { parentRunId } : {}),
        });
        const started = await this.start(task, request, work.runs);
        return this.detail(id, started.id);
      }
      request ??= this.records.addRequest(input.requestId, id, action, run.id, payload);
      if (action === 'cancel') {
        if (run.execution_mode === 'real') this.real.cancel(run.id);
        else this.mock.cancel(run.id);
      }
      if ((action === 'accept' || action === 'reject') && run.execution_mode === 'real') {
        await this.review(view, request, action);
      }
      if ((action === 'download' || action === 'cleanup') && run.execution_mode === 'real') {
        const delivery = await this.real.delivery(run.id, action === 'cleanup');
        if (delivery.package.sha256 !== input.packageHash || delivery.package.id !== view.pkg?.id) {
          throw new ApiError(409, 'PACKAGE_MISMATCH', '交付成果版本已变化，请刷新后重试');
        }
      }
      if (action === 'download') {
        if (!view.result) throw unavailable();
        this.records.complete(request);
        return view.result;
      }
      this.records.complete(request);
      return this.detail(id, run.id);
    });
  }

  private async exclusive<T extends WorkDetail | WorkResult>(
    id: string,
    key: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (this.pending) {
      if (this.pending.requestId !== id)
        throw new ApiError(409, 'BUSY', '另一个工作操作尚未完成，请稍后重试');
      if (this.pending.key !== key)
        throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', '请求 ID 已用于不同的工作操作');
      return this.pending.response as Promise<T>;
    }
    const response = Promise.resolve().then(fn);
    this.pending = { requestId: id, key, response };
    try {
      return await response;
    } finally {
      this.pending = undefined;
    }
  }

  private previous(requestId: string, taskId: string | null, action: WorkRequest['action'], payload: string) {
    const request = this.records.request(requestId);
    if (
      request &&
      (request.action !== action ||
        request.input_json !== payload ||
        (taskId !== null && taskId !== request.task_id))
    ) {
      throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', '请求 ID 已用于不同的工作操作');
    }
    return request;
  }

  private load(id: string, runId?: string): WorkRecord {
    const [task] = this.records.tasks(id);
    if (!task) throw missing();
    const runs = this.records.runs(id);
    const latest = runs.at(-1);
    const run = runId === undefined ? latest : runs.find((item) => item.id === runId);
    if (!latest || !run) throw missing();
    return { task, runs, latest, run };
  }

  private summary(task: WorkTask, latest: WorkRunSummary): WorkSummary {
    const ranAt = latest.finished_at ?? latest.created_at;
    return {
      id: task.id,
      title:
        this.options.examples.find((item) => item.id === task.work.exampleId)?.title ??
        summaryTitle(task.goal),
      state: attemptState(latest.state, latest.execution_mode === 'mock', latest.decision),
      mode: task.work.mode,
      archivedAt: task.archivedAt,
      latestRunId: latest.id,
      updatedAt: task.changedAt && task.changedAt > ranAt ? task.changedAt : ranAt,
    };
  }

  private attempt(run: WorkRun): WorkAttempt {
    const { instruction, parentRunId, requirements, once } = run.input_snapshot.task.work!;
    return {
      id: run.id,
      instruction,
      ...(parentRunId ? { parentRunId } : {}),
      ...(requirements ? { requirements } : {}),
      ...(once ? { once } : {}),
      state: attemptState(run.state, run.execution_mode === 'mock', run.decision),
      createdAt: run.created_at,
      finishedAt: run.finished_at,
    };
  }

  private view({ task, run, latest }: WorkRecord): WorkView {
    const attempt = this.attempt(run);
    const { progress, ...version } = this.output(run);
    const lock = this.store.resourceLock();
    const { result, actions, withoutAccess, requiresAccess } = inspectAttempt({
      ...version,
      id: run.id,
      latestId: latest.id,
      state: attempt.state,
      archived: !!task.archivedAt,
      active: run.state === 'running' ? null : this.store.activeRun(),
      locked: !!lock,
      cleaned:
        version.cleaned || (!version.demo && attempt.state === 'accepted' && this.records.cleaned(run.id)),
    });
    const realAccess =
      version.demo ||
      run.state === 'running' ||
      ((this.options.canReview?.(run) ?? true) && (!requiresAccess || this.options.canRun()));
    return {
      run,
      attempt,
      progress,
      result,
      pkg: version.pkg,
      check: version.check,
      lock,
      realAccess,
      actions: realAccess ? actions : withoutAccess,
    };
  }

  private output(run: WorkRun) {
    const demo = run.execution_mode === 'mock';
    const output: WorkOutput = demo
      ? {
          progress: this.demoProgress(run),
          result: run.state === 'succeeded' ? this.records.demoResult(run.id) : null,
        }
      : this.real.inspectWork(run);
    const decided =
      run.decidedPackageId && run.decidedHash
        ? { id: run.decidedPackageId, sha256: run.decidedHash }
        : undefined;
    return { ...output, demo, decided };
  }

  private *recent(runs: WorkRun[], latest: WorkResult | null, sourceRunId?: string) {
    for (let index = runs.length - 1; index >= 0; index--) {
      const run = runs[index]!;
      if (sourceRunId && sourceRunId !== run.id) continue;
      if (
        index !== runs.length - 1 &&
        run.execution_mode === 'real' &&
        this.options.canReview?.(run) === false
      )
        continue;
      const result =
        index === runs.length - 1
          ? latest
          : readableResult({ ...this.output(run), state: this.attempt(run).state });
      yield { id: run.id, readable: result !== null };
    }
  }

  private renderDemo(task: Task, history: Run[]) {
    const revisions: string[] = [];
    let current = task.work!;
    if (history.length) revisions.push(current.instruction);
    for (let i = history.length - 1; i > 0 && current.parentRunId; i--) {
      const prior = history[i]!;
      if (prior.id !== current.parentRunId) continue;
      current = prior.input_snapshot.task.work!;
      revisions.push(current.instruction);
    }
    return this.options.demoResult(task.goal, revisions.reverse(), task.work!.exampleId);
  }

  private demoProgress(run: Run): WorkStep[] {
    const steps = this.options.demoSteps(run.input_snapshot.task.work!.exampleId);
    const position = { prepare: 0, agent: 1, test: 2, review: 2, complete: 3 }[run.phase];
    if (run.state === 'succeeded') return steps.map((label) => ({ label, status: 'complete' }));
    return steps.slice(0, position + 1).map((label, index) => ({
      label,
      status: index < position ? 'complete' : run.state === 'running' ? 'active' : 'error',
    }));
  }

  private assertStart(mode: WorkContext['mode'], reviewingRunId?: string) {
    if (mode === 'codex' && !this.options.canRun()) throw disabled();
    this.store.assertResourcesAvailable();
    const active = this.store.activeRun();
    if (active && blocksStart(active, reviewingRunId)) {
      throw new ApiError(409, 'ACTIVE_RUN', '本机已有活动工作，请先处理当前执行', undefined, active.id);
    }
    if (mode === 'demo') this.mock.assertHealthy();
  }

  private async start(task: Task, request: WorkRequest, history: Run[] = []) {
    if (task.work!.mode === 'codex') {
      const { run } = await this.real.start(task.id, request.operation_id, {
        verify: true,
        expected_task_revision: task.revision,
      });
      this.records.complete(request);
      return run;
    }
    const { run, replay } = this.store.startRun(task.id, {
      execution_mode: 'mock',
      scenario: 'success',
      request_id: request.operation_id,
    });
    this.records.complete(request, this.renderDemo(run.input_snapshot.task, history));
    if (!replay) this.mock.start(run);
    return run;
  }

  private review(view: WorkView, request: WorkRequest, decision: 'accept' | 'reject' | 'revise', note = '') {
    if (!view.pkg) throw unavailable();
    return this.real.review(view.run.id, {
      request_id: request.operation_id,
      decision,
      package_id: view.pkg.id,
      package_sha256: view.pkg.sha256,
      note,
    });
  }
}
