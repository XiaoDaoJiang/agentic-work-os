import type {
  Handoff,
  HandoffFact,
  HandoffSnapshot,
  HandoffEvent,
  WorkAttempt,
  WorkResult,
  HandoffQuery,
  HandoffReply,
} from './work-contract.js';
import { nextRequirements, readableResult } from './work-domain.js';
import type { WorkRun, WorkStore } from './work-store.js';

export function projectHandoff(
  run: WorkRun,
  history: WorkAttempt[],
  times: ReturnType<WorkStore['handoffTimes']>,
  result?: WorkResult,
): Handoff {
  const task = run.input_snapshot.task;
  const work = task.work!;
  const current = history.at(-1)!;
  const workId = run.task_id,
    attemptId = run.id;
  const decisions: HandoffSnapshot['decisions'] = [];
  for (const { id, state } of history) {
    if (state === 'accepted' || state === 'rejected' || state === 'retained')
      decisions.push({ attemptId: id, state });
  }
  const snapshot: HandoffSnapshot = {
    v: 1,
    workId,
    attemptId,
    revision: task.revision,
    mode: work.mode,
    state: current.state,
    goal: task.goal,
    instruction: work.instruction,
    requirements: work.requirements,
    nextRequirements: nextRequirements(task.goal, work),
    parentRunId: work.parentRunId,
    once: work.once,
    decisions,
    references: result
      ? [{ id: attemptId, workId, attemptId, title: '第 ' + history.length + ' 次成果' }]
      : [],
  };
  const trace: HandoffFact[] = [];
  function add(seq: number, at: string, summary: string, event: HandoffEvent) {
    trace.push({ ...event, v: 1, workId, attemptId, seq, at, summary, id: attemptId + '_' + seq });
  }
  add(1, run.created_at, '已收到本次要求', { kind: 'attempt.started', source: 'workbench', ref: attemptId });
  if (times.sealedAt)
    add(times.sealedOrder + 1, times.sealedAt, '本次成果已封存', {
      kind: 'result.sealed',
      source: 'executor',
      ref: attemptId,
    });
  if (
    run.finished_at &&
    run.state !== 'completed' &&
    run.state !== 'waiting_review' &&
    run.state !== 'running'
  ) {
    add(2, run.finished_at, work.mode === 'demo' ? '演示已结束' : '本次执行已结束', {
      kind: 'execution.ended',
      source: 'executor',
      outcome: run.state === 'succeeded' ? 'success' : run.state,
      resources: work.mode === 'demo' || times.released ? 'released' : 'unknown',
    });
  }
  const decision = decisions.find((item) => item.attemptId === attemptId);
  if (decision && times.decidedAt) {
    const label = {
      accepted: work.mode === 'demo' ? '演示已确认' : '已验收',
      rejected: '已退回',
      retained: '已保留原稿',
    }[decision.state];
    add(times.decisionOrder ? times.decisionOrder + 1 : 3, times.decidedAt, label, {
      kind: 'review.decided',
      source: 'workbench',
      ref: 'decision_' + attemptId,
      resultRef: attemptId,
      outcome: decision.state,
    });
  }
  return { snapshot, trace, results: result ? { [attemptId]: result } : {} };
}

const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(id);
export function parseHandoffQuery(argv: string[]): HandoffQuery | undefined {
  const [op, target, ...options] = argv.filter((arg) => arg !== '--json');
  if (op === 'current') return target === undefined ? { op } : undefined;
  if (!validId(target)) return;
  if (op === 'read' && !options.length) return { op, ref: target };
  if (op === 'show' && !options.length) return { op, workId: target };
  if (op !== 'trace' || options.length % 2) return;
  const query: HandoffQuery = { op, workId: target };
  for (let i = 0; i < options.length; i += 2) {
    const value = options[i + 1]!;
    if (options[i] === '--attempt' && query.attemptId === undefined && validId(value))
      query.attemptId = value;
    else if (
      options[i] === '--after' &&
      query.after === undefined &&
      /^\d+$/.test(value) &&
      Number.isSafeInteger(Number(value))
    )
      query.after = Number(value);
    else return;
  }
  return query;
}

const states = ['ready', 'accepted', 'rejected', 'retained', 'failed', 'interrupted', 'running', 'cancelled'];
function validSnapshot(pack: Handoff) {
  const s = pack?.snapshot;
  if (
    !s ||
    s.v !== 1 ||
    !validId(s.workId) ||
    !validId(s.attemptId) ||
    !Number.isSafeInteger(s.revision) ||
    s.revision < 1 ||
    !['codex', 'demo'].includes(s.mode) ||
    !states.includes(s.state) ||
    typeof s.goal !== 'string' ||
    typeof s.instruction !== 'string' ||
    !Array.isArray(s.decisions) ||
    !s.decisions.every(
      (d) => validId(d?.attemptId) && ['accepted', 'retained', 'rejected'].includes(d.state),
    ) ||
    !Array.isArray(s.references) ||
    s.references.length > 1 ||
    !pack.results ||
    typeof pack.results !== 'object' ||
    Array.isArray(pack.results) ||
    Object.keys(pack.results).length !== s.references.length
  )
    return false;
  if (s.references.length) {
    const ref = s.references[0]!;
    if (
      ref?.id !== s.attemptId ||
      ref.workId !== s.workId ||
      ref.attemptId !== s.attemptId ||
      typeof ref.title !== 'string' ||
      !Object.hasOwn(pack.results, ref.id)
    )
      return false;
    if (
      s.mode === 'codex' &&
      (s.state !== 'accepted' || !s.decisions.some((d) => d.attemptId === ref.id && d.state === 'accepted'))
    )
      return false;
    if (
      !readableResult({
        result: pack.results[ref.id]!,
        state: s.state,
        delivery: s.mode === 'demo' ? 'preview' : 'matched',
      })
    )
      return false;
  }
  return true;
}

function orderedTrace(pack: Handoff) {
  if (!Array.isArray(pack.trace)) return;
  const { workId, attemptId } = pack.snapshot;
  const seen = new Map<string, HandoffFact>();
  const facts: HandoffFact[] = [];
  for (const fact of pack.trace) {
    if (
      fact?.v !== 1 ||
      !validId(fact.id) ||
      fact.attemptId !== attemptId ||
      fact.workId !== workId ||
      !Number.isSafeInteger(fact.seq) ||
      typeof fact.at !== 'string' ||
      !Number.isFinite(Date.parse(fact.at)) ||
      typeof fact.summary !== 'string' ||
      fact.summary.length > 180
    )
      return;
    const old = seen.get(fact.id);
    if (old) {
      if (JSON.stringify(old) !== JSON.stringify(fact)) return;
      continue;
    }
    if (fact.seq <= (facts.at(-1)?.seq ?? 0)) return;
    seen.set(fact.id, fact);
    facts.push(fact);
  }
  return facts[0]?.kind === 'attempt.started' ? facts : undefined;
}

export function queryHandoff(pack: Handoff, query: HandoffQuery): HandoffReply {
  if (!validSnapshot(pack)) return { status: 'invalid_pack' };
  const trace = orderedTrace(pack);
  if (!trace) return { status: 'invalid_pack' };
  const s = pack.snapshot;
  if (query.op === 'read') {
    if (!s.references.some((ref) => ref.id === query.ref)) return { status: 'unavailable' };
    return { status: 'ok', result: pack.results[query.ref]! };
  }
  if (query.op !== 'current' && query.workId !== s.workId) return { status: 'unavailable' };
  if (query.op === 'trace') {
    if (query.attemptId !== undefined && query.attemptId !== s.attemptId) return { status: 'unavailable' };
    const after = query.after ?? 0;
    if (!Number.isSafeInteger(after) || after < 0) return { status: 'invalid_query' };
    return {
      status: 'ok',
      workId: s.workId,
      attemptId: s.attemptId,
      events: trace.filter((event) => event.seq > after),
    };
  }
  if (query.op === 'current' || query.op === 'show') return { status: 'ok', ...s };
  return { status: 'invalid_query' };
}

export function resolveHandoff(packs: Handoff[], query: HandoffQuery): HandoffReply {
  if (!packs.length) return { status: 'unbound' };
  if (packs.length === 1) return queryHandoff(packs[0]!, query);
  const candidates = [];
  for (const pack of packs) {
    const current = queryHandoff(pack, { op: 'current' });
    if (current.status !== 'ok' || !('goal' in current)) return { status: 'invalid_pack' };
    if (query.op === 'read' && !current.references.some((ref) => ref.id === query.ref)) continue;
    if ((query.op === 'trace' || query.op === 'show') && query.workId !== current.workId) continue;
    if (query.op === 'trace' && query.attemptId && query.attemptId !== current.attemptId) continue;
    candidates.push(pack);
  }
  if (!candidates.length) return { status: 'unavailable' };
  if (candidates.length === 1) return queryHandoff(candidates[0]!, query);
  return {
    status: 'ambiguous',
    choices: candidates.map(({ snapshot: s }) => ({
      workId: s.workId,
      attemptId: s.attemptId,
      title: s.goal.slice(0, 60),
    })),
  };
}
