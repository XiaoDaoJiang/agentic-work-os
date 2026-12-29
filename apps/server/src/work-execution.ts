import { ApiError, type Run, type Task } from './contracts.js';
import type { MockExecutor } from './mock-executor.js';
import type { RealExecutor } from './real-executor.js';
import type { Store } from './store.js';

import type {
  WorkAction,
  WorkContext,
  WorkExample,
  WorkOutput,
  WorkResult,
  WorkStep,
} from './work-contract.js';
import { blocksStart, type Delivery } from './work-domain.js';
import type { WorkStore, WorkRequest, WorkRun, WorkRunSummary } from './work-store.js';

type ReviewCheck = 'identity' | 'current';

export interface WorkOptions {
  canRun: () => boolean;
  canReview: (run: Run, check: ReviewCheck) => boolean;
  examples: WorkExample[];
  demoResult: (original: string, revisions: string[], exampleId?: string) => WorkResult;
  demoSteps: (exampleId?: string) => string[];
}

const disabled = () => new ApiError(403, 'CAPABILITY_DISABLED', '当前本机配置未开放真实执行和交付');

export type WorkDrivers = [
  mock: Pick<MockExecutor, 'assertHealthy' | 'start' | 'cancel'>,
  real: Pick<RealExecutor, 'driverName' | 'inspectWork' | 'start' | 'cancel' | 'delivery' | 'review'>,
  options: WorkOptions,
];

export function deliveryState(
  output: WorkOutput,
  run: Pick<WorkRun, 'state' | 'decidedPackageId' | 'decidedHash'>,
): Delivery {
  const { pkg, check } = output;
  if (
    !pkg ||
    (run.state === 'completed' && (pkg.id !== run.decidedPackageId || pkg.sha256 !== run.decidedHash))
  )
    return 'missing';
  return check === 'passed' || check === 'failed' ? 'matched' : 'unmatched';
}

export class WorkExecution {
  constructor(
    private readonly store: Store,
    private readonly records: WorkStore,
    private readonly mock: WorkDrivers[0],
    private readonly real: WorkDrivers[1],
    private readonly options: WorkOptions,
  ) {}

  driverInfo(run: WorkRun | WorkRunSummary) {
    if (run.execution_mode === 'mock') return {};
    const id = 'input_snapshot' in run ? run.input_snapshot.execution?.profile_id : run.profileId;
    return { driverName: this.real.driverName?.(id) ?? null };
  }

  private canReview(run: Run, check: ReviewCheck) {
    return typeof this.options.canReview === 'function' && this.options.canReview(run, check) === true;
  }

  canRead(run: Run) {
    return run.execution_mode === 'mock' || this.canReview(run, 'current');
  }

  private canRun() {
    return typeof this.options.canRun === 'function' && this.options.canRun() === true;
  }

  canAct(run: Run, requiresAccess: boolean) {
    return (
      run.execution_mode === 'mock' ||
      run.state === 'running' ||
      (this.canReview(run, 'identity') && (!requiresAccess || this.canRun()))
    );
  }

  inspect(run: WorkRun) {
    const demo = run.execution_mode === 'mock';
    const output: WorkOutput = demo
      ? {
          progress: this.demoProgress(run),
          result: run.state === 'succeeded' ? this.records.demoResult(run.id) : null,
        }
      : this.real.inspectWork(run);
    const { pkg } = output;
    const delivery: Delivery = demo ? 'preview' : deliveryState(output, run);
    const verifyDelivery = async (cleanup = false) => {
      if (!pkg) throw new ApiError(409, 'PACKAGE_MISMATCH', '无法核对交付成果。');
      const sent = await this.real.delivery(run.id, cleanup);
      if (sent.package.sha256 !== pkg.sha256 || sent.package.id !== pkg.id)
        throw new ApiError(409, 'PACKAGE_MISMATCH', '交付成果版本已变化，请刷新后重试');
    };
    const apply = async (action: WorkAction, request: WorkRequest, note = '') => {
      if (action === 'cancel') {
        if (demo) this.mock.cancel(run.id);
        else this.real.cancel(run.id);
        return;
      }
      if (demo || action === 'archive' || action === 'restore') return;
      if (!pkg)
        throw new ApiError(409, 'WORK_ACTION_UNAVAILABLE', '当前无法进行此操作，请刷新后查看可用操作');
      if (action === 'download' || action === 'cleanup') {
        return verifyDelivery(action === 'cleanup');
      }
      await this.real.review(run.id, {
        request_id: request.operation_id,
        decision: action,
        package_id: pkg.id,
        package_sha256: pkg.sha256,
        note,
      });
    };
    return {
      progress: output.progress,
      result: output.result,
      check: output.check,
      delivery,
      packageHash: pkg?.sha256 ?? null,
      cleaned: output.cleaned || (!demo && run.decision === 'accept' && this.records.cleaned(run.id)),
      apply,
      verifyDelivery,
    };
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

  assertAuthority(mode: WorkContext['mode']) {
    if (mode === 'codex' && (typeof this.options.canReview !== 'function' || !this.canRun()))
      throw disabled();
  }

  assertStart(mode: WorkContext['mode']) {
    this.assertAuthority(mode);
    this.store.assertResourcesAvailable();
    const active = this.store.activeRun();
    if (active && blocksStart(active)) {
      throw new ApiError(
        409,
        'ACTIVE_RUN',
        '本机已有工作在执行，请等待完成或确认停止。',
        undefined,
        active.id,
      );
    }
    if (mode === 'demo') this.mock.assertHealthy();
  }

  async start(
    task: Task,
    request: WorkRequest,
    history: Run[] = [],
    text?: { summary: string; verify: (runId: string) => void },
  ) {
    if (task.work!.mode === 'codex') {
      const { run } = await this.real.start(
        task.id,
        request.operation_id,
        {
          verify: true,
          expected_task_revision: task.revision,
        },
        undefined,
        text,
      );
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
}
