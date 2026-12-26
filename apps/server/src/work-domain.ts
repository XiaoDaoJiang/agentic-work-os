import type { RunState } from './contracts.js';
import type {
  WorkAction,
  WorkChange,
  WorkContext,
  WorkOutput,
  WorkResult,
  WorkState,
} from './work-contract.js';

type Decision = 'accept' | 'reject' | 'revise' | null;
type ActiveAttempt = { id: string; state: RunState } | null;

// 决定描述当时发生的事。后来成果不可读，不会把接受改成失败或退回。
export function attemptState(state: RunState, demo: boolean, decision: Decision): WorkState {
  if (state === 'waiting_review') return 'ready';
  if (state === 'succeeded') {
    if (!demo) return 'failed';
    if (!decision) return 'ready';
  } else if (state !== 'completed') return state;
  else if (!decision) return 'failed';
  if (decision === 'revise') return 'retained';
  return decision === 'accept' ? 'accepted' : 'rejected';
}

function validFile(file: WorkResult['outputs'][number]) {
  return (
    typeof file?.name === 'string' &&
    file.name.trim().length > 0 &&
    typeof file.mimeType === 'string' &&
    file.mimeType.trim().length > 0 &&
    typeof file.base64 === 'string' &&
    file.base64.length % 4 === 0 &&
    /^[A-Za-z0-9+/]*={0,2}$/.test(file.base64)
  );
}

type Version = Pick<WorkOutput, 'result' | 'pkg'> & {
  state: WorkState;
  demo: boolean;
  decided?: WorkOutput['pkg'];
};

export function readableResult({ state, demo, result, pkg, decided }: Version): WorkResult | null {
  if (!['ready', 'accepted', 'rejected', 'retained'].includes(state)) return null;
  if (!demo && (!pkg || (state !== 'ready' && !decided))) return null;
  if (decided && (pkg?.id !== decided.id || pkg.sha256 !== decided.sha256)) return null;
  if (typeof result?.summary !== 'string' || !Array.isArray(result.outputs)) return null;
  if (!result.summary.trim() && !result.outputs.length) return null;
  return result.outputs.every(validFile) ? result : null;
}

// 尝试按新到旧提供，找到可读成果就停止，不必打开其余历史封包。
export function revisionSource(recent: Iterable<{ id: string; readable: boolean }>) {
  for (const { id, readable } of recent) if (readable) return id;
  return undefined;
}

export function nextRequirements(goal: string, { requirements = '', instruction, once }: WorkContext) {
  if (
    once ||
    instruction === goal ||
    requirements.split('\n').includes(instruction) ||
    requirements === instruction
  )
    return requirements;
  return requirements ? requirements + '\n' + instruction : instruction;
}

export function blocksStart(active: ActiveAttempt, reviewingId?: string) {
  return !!active && !(active.state === 'waiting_review' && active.id === reviewingId);
}

function needsAccess(action: WorkAction) {
  return action !== 'cancel' && action !== 'archive' && action !== 'restore';
}

export function targetConflict(
  action: WorkAction,
  input: Pick<WorkChange, 'runId' | 'packageHash'>,
  latestId: string,
  packageHash: string | null,
) {
  if (input.runId !== latestId && action !== 'download' && action !== 'cleanup') return 'STALE_WORK_ATTEMPT';
  if (needsAccess(action) && input.packageHash !== packageHash) return 'PACKAGE_MISMATCH';
  return null;
}

type AttemptFacts = Version &
  Pick<WorkOutput, 'check' | 'cleaned'> & {
    id: string;
    latestId: string;
    archived: boolean;
    active: ActiveAttempt;
    locked: boolean;
  };

export function inspectAttempt(facts: AttemptFacts) {
  const result = readableResult(facts);
  const actions = workActions(facts, result !== null);
  const withoutAccess = facts.demo ? actions : actions.filter((action) => !needsAccess(action));
  return { result, actions, withoutAccess, requiresAccess: actions.length !== withoutAccess.length };
}

function workActions(facts: AttemptFacts, readable: boolean): WorkAction[] {
  const { id, state, demo, pkg, locked, active, check } = facts;
  const latest = facts.latestId === id;
  if (state === 'running') return latest ? ['cancel'] : [];

  const actions: WorkAction[] = [];
  const verifiedVersion = check === 'passed' || check === 'failed';
  const delivery = state === 'accepted' && pkg && verifiedVersion && !locked && active?.state !== 'running';
  if (readable && (demo || delivery)) {
    actions.push('download');
    if (!demo && !facts.cleaned) actions.push('cleanup');
  }
  if (!latest) return actions;
  if (facts.archived) return [...actions, 'restore'];
  const reviewing = !demo && state === 'ready';
  if (!reviewing) actions.push('archive');
  const retryable = state === 'failed' || state === 'cancelled' || state === 'interrupted';
  const canStart = !locked && !blocksStart(active, reviewing ? id : undefined);
  if (canStart && (retryable || readable)) actions.push('revise');
  if (state === 'ready' && (demo ? readable : pkg)) {
    actions.push('reject');
    if (readable && (demo || (canStart && verifiedVersion))) actions.push('accept');
  }
  return actions;
}
