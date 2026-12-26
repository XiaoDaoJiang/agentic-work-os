import type { RunState } from './contracts.js';
import type { WorkAction, WorkContext, WorkResult, WorkState } from './work-contract.js';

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

export type Delivery = 'preview' | 'missing' | 'unmatched' | 'matched';
type Version = { state: WorkState; result: WorkResult | null; delivery: Delivery };
export function readableResult({ state, result, delivery }: Version): WorkResult | null {
  if (!['ready', 'accepted', 'rejected', 'retained'].includes(state) || delivery === 'missing') return null;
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
  if (once || instruction === goal || `\n${requirements}\n`.includes(`\n${instruction}\n`))
    return requirements;
  return requirements ? requirements + '\n' + instruction : instruction;
}

export function blocksStart(active: ActiveAttempt, reviewingId?: string) {
  return !!active && !(active.state === 'waiting_review' && active.id === reviewingId);
}

function needsAccess(action: WorkAction) {
  return action !== 'cancel' && action !== 'archive' && action !== 'restore';
}

export function targetConflict(action: WorkAction, runId: string, latestId: string, sameVersion: boolean) {
  if (runId !== latestId && action !== 'download' && action !== 'cleanup') return 'STALE_WORK_ATTEMPT';
  if (needsAccess(action) && !sameVersion) return 'PACKAGE_MISMATCH';
  return null;
}

type AttemptFacts = Version & {
  cleaned?: boolean;
  id: string;
  latestId: string;
  archived: boolean;
  active: ActiveAttempt;
  locked: boolean;
};

export function inspectAttempt(facts: AttemptFacts) {
  const result = readableResult(facts);
  const actions = workActions(facts, result !== null);
  const withoutAccess =
    facts.delivery === 'preview' ? actions : actions.filter((action) => !needsAccess(action));
  return { result, actions, withoutAccess, requiresAccess: actions.length !== withoutAccess.length };
}

function workActions(facts: AttemptFacts, readable: boolean): WorkAction[] {
  const { id, state, locked, active } = facts;
  const preview = facts.delivery === 'preview';
  const latest = facts.latestId === id;
  if (state === 'running') return latest ? ['cancel'] : [];

  const actions: WorkAction[] = [];
  const matchedVersion = facts.delivery === 'matched';
  const delivery = state === 'accepted' && matchedVersion && !locked && active?.state !== 'running';
  if (readable && (preview || delivery)) {
    actions.push('download');
    if (!preview && !facts.cleaned) actions.push('cleanup');
  }
  if (!latest) return actions;
  if (facts.archived) return [...actions, 'restore'];
  const reviewing = !preview && state === 'ready';
  if (!reviewing) actions.push('archive');
  const retryable = state === 'failed' || state === 'cancelled' || state === 'interrupted';
  const canStart = !locked && !blocksStart(active, reviewing ? id : undefined);
  if (canStart && (retryable || readable)) actions.push('revise');
  if (state === 'ready' && (preview ? readable : facts.delivery !== 'missing')) {
    actions.push('reject');
    if (readable && (preview || (canStart && matchedVersion))) actions.push('accept');
  }
  return actions;
}
