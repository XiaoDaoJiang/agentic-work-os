import {
  validMaterialName,
  maxMaterialCount,
  maxMaterialBytes,
  exampleEdit,
  isTextSource,
} from './work-contract.js';
import { ApiError } from './contracts.js';
import { WorkExecution, type WorkDrivers } from './work-execution.js';
import { textSha256 } from './work-output.js';
import { projectHandoff } from './work-handoff.js';
import { projectWorkTrace, type TraceObserver } from './work-trace.js';
import type { Store } from './store.js';
import { WorkOrganization, workDirectories } from './work-organization.js';
import { WorkPractices } from './work-practices.js';
import type {
  TextMaterial,
  TextSource,
  TextSubmission,
  WorkAction,
  WorkAttempt,
  WorkChange,
  WorkDetail,
  WorkExample,
  WorkInput,
  WorkList,
  WorkResult,
  WorkSearchHits,
  WorkSummary,
  WorkTrace,
} from './work-contract.js';
import {
  attemptState,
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

export type { WorkOptions } from './work-execution.js';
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
const sourceUnavailable = () =>
  new ApiError(
    409,
    'TEXT_SOURCE_UNAVAILABLE',
    '无法核对原稿的项目、版本或使用权限。请重新选用或移除这份材料。',
  );
const unavailable = (message = '当前无法进行此操作，请刷新后查看可用操作') =>
  new ApiError(409, 'WORK_ACTION_UNAVAILABLE', message);
type WorkRecord = { task: WorkTask; runs: WorkRun[]; latest: WorkRun; run: WorkRun };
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

export function readMaterials(value: unknown) {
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

function practiceRef(practiceId: unknown) {
  if (practiceId === undefined) return {};
  if (typeof practiceId !== 'string' || !requestPattern.test(practiceId)) throw invalid('请选择有效的做法。');
  return { practiceId };
}

function textReference(raw: unknown) {
  if (raw === undefined) return {};
  if (!isTextSource(raw)) throw invalid('请选择有效的文字材料。');
  const { workId, attemptId, project, sha256, packageHash } = raw;
  return { textSource: { workId, attemptId, project, sha256, ...(packageHash ? { packageHash } : {}) } };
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
    ...practiceRef(value.practiceId),
  };
}

function parseChange(action: WorkAction, raw: unknown): WorkChange {
  const value = fields(raw, [
    'runId',
    'requestId',
    'packageHash',
    ...(action === 'revise'
      ? ['instruction', 'materials', 'sourceRunId', 'requirements', 'once', 'practiceId']
      : []),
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
  readonly organization: WorkOrganization;
  readonly practices: WorkPractices;
  private readonly records: WorkStore;
  private pending?: { requestId: string; key: string; response: Promise<WorkDetail | WorkResult> };

  private readonly execution: WorkExecution;
  private readonly examples: WorkExample[];
  constructor(
    private readonly store: Store,
    ...drivers: WorkDrivers
  ) {
    this.records = new WorkStore(store);
    this.execution = new WorkExecution(store, this.records, ...drivers);
    this.examples = drivers[2].examples;
    this.organization = new WorkOrganization(store, this);
    this.practices = new WorkPractices(store, this.organization, (id, runId) => {
      const work = this.load(id, runId);
      const view = this.view(work);
      if (view.attempt.state !== 'accepted' || !view.result || !view.actions.includes('download')) return;
      const { mode, title } = this.summary(work.task, work.latest);
      return { mode, title, version: work.runs.indexOf(work.run) + 1 };
    });
  }

  matchingGoals(query: string, history = false) {
    const words = [...new Set(query.normalize().toLowerCase().split(/\s+/).filter(Boolean))];
    const hits: WorkSearchHits = { goals: {}, revisions: {} };
    if (!words.length) return history ? hits : hits.goals;
    const matching = (value: string) => {
      const text = value.normalize().toLowerCase();
      return words.filter((word) => text.includes(word));
    };
    for (const row of this.records.goals()) {
      const found = matching(String(row.goal));
      if (found.length) hits.goals[String(row.id)] = found;
    }
    if (!history) return hits.goals;
    for (const row of this.records.revisions()) {
      const id = String(row.task_id);
      const found = matching(String(row.instruction)).filter((word) => !hits.goals[id]?.includes(word));
      if (!found.length) continue;
      const versions = (hits.revisions[id] ??= []);
      if (versions.some((newer) => found.every((word) => newer.words.includes(word)))) continue;
      versions.push({ runId: String(row.id), version: Number(row.version), words: found });
    }
    return hits;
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
      examples: this.examples,
      busy,
      activeWorkId: activeWorkId && works.some((work) => work.id === activeWorkId) ? activeWorkId : null,
    };
  }

  async detail(id: string, runId?: string): Promise<WorkDetail> {
    const work = this.load(id, runId);
    const { run, latest } = work;
    const view = this.view(work);
    const { attempt, result, packageHash, lock, active, realAccess } = view;
    let notice: string | null = null;
    if (lock && !active && (run.state !== 'running' || lock.run_id !== run.id)) {
      notice = '本机资源仍被锁定。已有结果可以查看，等待资源检查后再继续。';
    } else if (run.execution_mode === 'real' && run.state !== 'running' && !realAccess) {
      notice = '这次工作使用的本机配置已变化。你仍可查看历史，暂时无法操作这份成果。';
    } else if (run.terminal_reason === 'work_result_missing') {
      notice = '没有收到正文或文件，请换个说法后重试。';
    } else if (['ready', 'accepted', 'rejected', 'retained'].includes(attempt.state) && !result) {
      notice = '本次成果暂时无法读取，请保留记录并检查本机成果。';
    } else if (active && run.execution_mode === 'real' && result) {
      notice = '其他工作正在执行。可先查看内容，待执行结束后再操作这份成果。';
    } else if (run.state === 'waiting_review') {
      notice =
        view.check === 'changed'
          ? '检查期间文件发生变化。请退回这次结果或继续修改。'
          : view.check !== 'passed'
            ? '文件检查未通过。请仔细核对成果后再决定。'
            : '可现在处理，也可稍后验收，不影响开始其他工作。';
    } else if (run.state === 'failed') {
      notice =
        run.terminal_reason === 'agent_timeout'
          ? '本次处理超过了时间限制。可以把任务拆小，继续修改。'
          : attempt.driverName
            ? `这次未能完成。请检查本机 ${attempt.driverName} 的连接和登录状态，或调整要求后再试。`
            : '这次未能完成。请检查本机执行环境，或调整要求后再试。';
    }
    const { textMaterial } = this.material(run);
    return {
      ...(textMaterial ? { textMaterial } : {}),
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
      packageHash,
    };
  }

  private project({ run, runs }: WorkRecord, result?: WorkResult) {
    const history = runs.slice(0, runs.indexOf(run) + 1).map((item) => this.attempt(item));
    return projectHandoff(run, history, this.records.handoffTimes(run), result);
  }

  private origin(source: TextSource, targetId?: string) {
    try {
      if (targetId && (source.workId === targetId || this.organization.project(targetId) !== source.project))
        return;
      if (this.organization.project(source.workId) !== source.project) return;
      const work = this.load(source.workId, source.attemptId);
      if (this.execution.canRead(work.run)) return work;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    }
  }

  textSubmission(id: string): TextSubmission {
    const row = this.records.textSubmission(requestId(id));
    if (!row) return { status: 'absent' };
    const { workId, attemptId, project } = row;
    const selected = row.source && JSON.parse(row.source);
    if (!isTextSource(selected) || (attemptId && !this.execution.canRead(this.store.getRun(attemptId))))
      throw missing();
    const submission: TextSubmission = attemptId
      ? { status: 'started', workId, attemptId }
      : { status: 'pending' };
    if (workId === selected.workId || project !== selected.project) return submission;
    const work = this.origin(selected);
    if (work && this.readText(work, selected))
      submission.source = { ...selected, version: work.runs.indexOf(work.run) + 1 };
    return submission;
  }

  textSource(workId: string, attemptId: string) {
    const work = this.load(workId, attemptId);
    if (!this.execution.canRead(work.run)) throw sourceUnavailable();
    const { result, actions, packageHash } = this.view(work);
    if (!result?.summary.trim() || !actions.includes('download')) throw sourceUnavailable();
    return {
      workId,
      attemptId,
      project: this.organization.project(workId),
      sha256: textSha256(result.summary),
      ...(packageHash ? { packageHash } : {}),
      version: work.runs.indexOf(work.run) + 1,
    };
  }

  private material(run: WorkRun, metadataOnly = false): Pick<WorkTrace, 'textMaterial' | 'textReceipt'> {
    const selected = this.records.textSource(run);
    if (!selected) return {};
    const { delivery, textReceipt } = this.records.textDelivery(run, selected);
    const textMaterial: TextMaterial = { delivery };
    const material = { textMaterial, textReceipt };
    if (!this.execution.canRead(run)) return material;
    const work = this.origin(selected, run.task_id);
    if (!work) return material;
    const origin = work.run;
    if (origin.execution_mode === 'real') {
      if (
        origin.decision !== 'accept' ||
        origin.state !== 'completed' ||
        origin.decidedHash !== selected.packageHash ||
        !this.execution.canAct(origin, true) ||
        this.store.resourceLock() ||
        this.store.activeRun()
      )
        return material;
    } else if (origin.state !== 'succeeded' || selected.packageHash) return material;
    if (!this.records.hasTextResult(origin)) return material;
    if (!metadataOnly && !this.readText(work, selected)) return material;
    textMaterial.source = { ...selected, version: work.runs.indexOf(origin) + 1 };
    return material;
  }

  private readText(work: WorkRecord, source: TextSource, startingRunId?: string) {
    const view = this.view(work, startingRunId);
    const summary = view.result?.summary;
    if (
      !view.actions.includes('download') ||
      view.packageHash !== (source.packageHash ?? null) ||
      !summary?.trim() ||
      textSha256(summary) !== source.sha256
    )
      return;
    return { summary, verify: view.verifyDelivery };
  }

  private checkText(source: TextSource, startingRunId?: string, targetId?: string) {
    const work = this.origin(source, targetId);
    const text = work && this.readText(work, source, startingRunId);
    if (!text) throw sourceUnavailable();
    return text;
  }

  trace(id: string, runId?: string, observe?: TraceObserver) {
    const work = this.load(id, runId);
    const { run, runs } = work;
    if (!this.execution.canRead(run)) throw missing();
    const pack = this.project(work);
    const parent = runs.find((item) => item.id === pack.snapshot.parentRunId);
    const readable = parent && runs.indexOf(parent) < runs.indexOf(run) && this.execution.canRead(parent);
    const trace = projectWorkTrace(pack, this.records.submission(run), readable ? parent.id : undefined);
    const { textMaterial, textReceipt } = this.material(run, true);
    if (textReceipt) trace.textReceipt = textReceipt;
    if (textMaterial) {
      trace.textMaterial = textMaterial;
      const started = trace.events.find((event) => event.kind === 'attempt.started');
      if (textMaterial.source && started) {
        const { workId, attemptId } = textMaterial.source;
        trace.links.push({ kind: 'selectedFrom', eventId: started.id, workId, attemptId });
      } else trace.unavailable++;
    }
    if (observe) {
      for (const { kind, startEventId, endEventId, durationMs } of trace.activities) {
        void Promise.resolve()
          .then(() => observe({ attemptId: run.id, kind, startEventId, endEventId, durationMs }))
          .catch(() => undefined);
      }
    }
    return trace;
  }

  async handoff(id: string, runId: string, include?: unknown) {
    if (!runId) throw invalid('请选择要交接的版本。');
    const work = this.load(id, runId);
    const { run } = work;
    if (!this.execution.canRead(run))
      throw unavailable('当前配置无法交接这版工作。请恢复对应的本机配置和交付资格后再读取。');
    if (
      include !== undefined &&
      (!include || typeof include !== 'object' || !('runId' in include) || include.runId !== run.id)
    )
      throw invalid('交接版本不一致。');
    const result = include ? await this.change(id, 'download', include) : undefined;
    if (result && !('outputs' in result)) throw unavailable();
    return this.project(work, result);
  }

  async create(raw: unknown): Promise<WorkDetail> {
    const value = fields(raw, [
      'mode',
      'instruction',
      'requestId',
      'exampleId',
      'textSource',
      'materials',
      'practiceId',
      'directories',
    ]);
    if (value.mode !== 'demo' && value.mode !== 'codex') throw invalid('请选择一种运行模式');
    if (value.exampleId !== undefined && typeof value.exampleId !== 'string') throw invalid('示例不合法');
    const text = instruction(value.instruction);
    const example = this.examples.find(
      (item) =>
        item.id === value.exampleId &&
        (item.instruction.trim() === text || (value.mode === 'demo' && exampleEdit(item, text))),
    );
    const directories = value.directories === undefined ? [] : workDirectories(value.directories);
    const input: WorkInput = {
      ...(directories.length ? { directories } : {}),
      mode: value.mode,
      instruction: text,
      requestId: requestId(value.requestId),
      ...(example ? { exampleId: example.id } : {}),
      ...textReference(value.textSource),
      ...readMaterials(value.materials),
      ...practiceRef(value.practiceId),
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
      const source = input.textSource;
      const practice = input.practiceId ? this.practices.resolve(input.practiceId, input.mode) : undefined;
      if (source && practice && practice.project !== source.project)
        throw new ApiError(
          409,
          'PRACTICE_PROJECT_MISMATCH',
          '做法与文字材料的项目不同。请移除做法或移除材料后再试。',
        );
      this.execution.assertStart(input.mode);
      if (source?.packageHash) {
        await this.checkText(source).verify();
        if (practice) this.practices.resolve(practice.id, input.mode);
        this.execution.assertStart(input.mode);
      }
      const summary = source && this.checkText(source).summary;
      if (!request) {
        const {
          requestId,
          directories,
          materials: _materials,
          practiceId: _practiceId,
          textSource,
          ...work
        } = input;
        request = this.records.create(
          requestId,
          { ...work, ...(practice ? { practice } : {}) },
          payload,
          directories,
          textSource?.project,
        );
      }
      const taskId = request.task_id;
      const started = await this.execution.start(
        this.store.getTask(taskId),
        request,
        [],
        source && summary
          ? {
              summary,
              recheckSource: (id) => {
                this.execution.assertAuthority(input.mode);
                this.checkText(source, id, taskId);
              },
            }
          : undefined,
      );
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
      if (
        request &&
        (action === 'accept' || action === 'reject') &&
        this.store.getReviewDecision(run.id)?.request_id === request.operation_id
      ) {
        this.records.complete(request);
        return this.detail(id, run.id);
      }
      const view = this.view(work);
      const conflict = targetConflict(
        action,
        input.runId,
        work.latest.id,
        input.packageHash === view.packageHash,
      );
      if (conflict === 'STALE_WORK_ATTEMPT')
        throw new ApiError(409, conflict, '工作已有更新的尝试，请打开最新版继续');
      if (conflict) throw new ApiError(409, conflict, '成果版本已变化，请刷新后重试');
      if (action === 'revise') this.execution.assertStart(work.task.work.mode);
      if (!view.actions.includes(action)) throw unavailable();
      if (action === 'revise') {
        const autoFallback = !input.sourceRunId && !view.result && work.runs.length > 1;
        const source = input.sourceRunId ?? request?.parentRunId;
        if (autoFallback && request && source === undefined)
          throw invalid('无法确定上次使用的起稿版本，请重新选择。');
        const parentRunId =
          source === null ? undefined : revisionSource(this.recent(work.runs, view.result, source));
        if (source && !parentRunId) throw invalid('所选版本的成果不可用，请重新选择。');
        const requirements =
          input.requirements ??
          requirementsText(nextRequirements(work.task.goal, run.input_snapshot.task.work!));
        const practice = input.practiceId
          ? this.practices.resolve(input.practiceId, work.task.work.mode, id)
          : undefined;
        request ??= this.records.addRequest(
          input.requestId,
          id,
          action,
          run.id,
          autoFallback ? JSON.stringify({ ...input, parentRunId: parentRunId ?? null }) : payload,
        );
        const { mode, exampleId } = work.task.work;
        if (run.state === 'waiting_review') {
          await view.apply('revise', request, input.instruction!);
          this.execution.assertStart(mode);
          if (practice) this.practices.resolve(practice.id, mode, id);
        }
        const task = this.records.revise(work.task, {
          mode,
          instruction: input.instruction!,
          ...(practice ? { practice } : {}),
          ...(requirements ? { requirements } : {}),
          ...(input.once ? { once: input.once } : {}),
          ...(exampleId ? { exampleId } : {}),
          ...(parentRunId ? { parentRunId } : {}),
        });
        const started = await this.execution.start(task, request, work.runs);
        return this.detail(id, started.id);
      }
      request ??= this.records.addRequest(input.requestId, id, action, run.id, payload);
      await view.apply(action, request);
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

  private summary(task: WorkTask, latest: WorkRunSummary | WorkRun): WorkSummary {
    const ranAt = latest.finished_at ?? latest.created_at;
    return {
      id: task.id,
      title: this.examples.find((item) => item.id === task.work.exampleId)?.title ?? summaryTitle(task.goal),
      state: attemptState(latest.state, latest.execution_mode === 'mock', latest.decision),
      mode: task.work.mode,
      ...this.execution.driverInfo(latest),
      archivedAt: task.archivedAt,
      latestRunId: latest.id,
      createdAt: task.created_at,
      updatedAt: task.changedAt && task.changedAt > ranAt ? task.changedAt : ranAt,
    };
  }

  private attempt(run: WorkRun): WorkAttempt {
    const { instruction, parentRunId, requirements, once, practice } = run.input_snapshot.task.work!;
    return {
      id: run.id,
      ...this.execution.driverInfo(run),
      instruction,
      ...(parentRunId ? { parentRunId } : {}),
      ...(requirements ? { requirements } : {}),
      ...(once ? { once } : {}),
      ...(practice ? { practice } : {}),
      ...(run.rating ? { rating: run.rating } : {}),
      state: attemptState(run.state, run.execution_mode === 'mock', run.decision),
      createdAt: run.created_at,
      finishedAt: run.finished_at,
    };
  }

  private view({ task, run, latest }: WorkRecord, startingRunId?: string) {
    const attempt = this.attempt(run);
    const version = this.execution.inspect(run);
    const lock = this.store.resourceLock();
    const active = run.state === 'running' ? null : this.store.activeRun();
    const { result, actions, withoutAccess, requiresAccess } = inspectAttempt({
      result: version.result,
      delivery: version.delivery,
      cleaned: version.cleaned,
      id: run.id,
      latestId: latest.id,
      state: attempt.state,
      archived: !!task.archivedAt,
      active: active && active.id !== startingRunId ? active : null,
      locked: !!lock && lock.run_id !== startingRunId,
    });
    const realAccess = this.execution.canAct(run, requiresAccess);
    return {
      ...version,
      attempt,
      result,
      lock,
      active,
      realAccess,
      actions: realAccess ? actions : withoutAccess,
    };
  }

  private *recent(runs: WorkRun[], latest: WorkResult | null, sourceRunId?: string) {
    for (let index = runs.length - 1; index >= 0; index--) {
      const run = runs[index]!;
      if (sourceRunId && sourceRunId !== run.id) continue;
      if (index !== runs.length - 1 && !this.execution.canRead(run)) continue;
      const result =
        index === runs.length - 1
          ? latest
          : readableResult({ ...this.execution.inspect(run), state: this.attempt(run).state });
      yield { id: run.id, readable: result !== null };
    }
  }
}
