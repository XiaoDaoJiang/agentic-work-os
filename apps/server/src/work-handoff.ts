import { isDeepStrictEqual } from 'node:util';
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
  let parentVersion;
  for (const [index, { id, state }] of history.entries()) {
    if (id === work.parentRunId) parentVersion = index + 1;
    if (state === 'accepted' || state === 'rejected' || state === 'retained')
      decisions.push({ attemptId: id, state });
  }
  const snapshot: HandoffSnapshot = {
    v: 1,
    workId,
    attemptId,
    attemptNumber: history.length,
    revision: task.revision,
    mode: work.mode,
    state: current.state,
    goal: task.goal,
    instruction: work.instruction,
    requirements: work.requirements,
    nextRequirements: nextRequirements(task.goal, work),
    parentRunId: work.parentRunId,
    parentVersion,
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
  const pending = new Map<string, string>();
  for (const { sequence, opened, fact } of times.interactions ?? []) {
    const { id: ref, at, kind, blocking, outcome } = fact;
    const seq = sequence * 2;
    if (opened) {
      pending.set(ref, attemptId + '_' + seq);
      add(seq, at, kind === 'question' ? 'Agent 提出了问题' : '收到操作许可请求', {
        kind: kind === 'question' ? 'question.opened' : 'permission.opened',
        source: 'adapter',
        ref,
        blocking,
      });
      continue;
    }
    const replyTo = pending.get(ref);
    if (!replyTo || !outcome) continue;
    pending.delete(ref);
    if (kind === 'question' && outcome !== 'denied')
      add(seq, at, outcome === 'answered' ? '已确认收到答复' : '问题已失效', {
        kind: 'question.closed',
        source: 'adapter',
        ref,
        replyTo,
        outcome,
      });
    if (kind === 'permission' && outcome !== 'answered')
      add(seq, at, outcome === 'denied' ? '已拒绝操作' : '许可请求已失效', {
        kind: 'permission.closed',
        source: 'adapter',
        ref,
        replyTo,
        outcome,
      });
  }
  if (times.sealedAt)
    add(times.sealedOrder * 2, times.sealedAt, '本次成果已封存', {
      kind: 'result.sealed',
      source: 'executor',
      ref: attemptId,
    });
  if (times.readyAt && times.sealedAt && times.released) {
    add(times.sealedOrder * 2 + 1, times.readyAt, '执行已结束，资源已释放', {
      kind: 'execution.ended',
      source: 'executor',
      outcome: 'success',
      resources: 'released',
    });
  }
  if (
    run.finished_at &&
    run.state !== 'completed' &&
    run.state !== 'waiting_review' &&
    run.state !== 'running'
  ) {
    add(
      (trace.at(-1)?.seq ?? 1) + 1,
      run.finished_at,
      work.mode === 'demo' ? '演示已结束' : '本次执行已结束',
      {
        kind: 'execution.ended',
        source: 'executor',
        outcome: run.state === 'succeeded' ? 'success' : run.state,
        resources: work.mode === 'demo' || times.released ? 'released' : 'unknown',
      },
    );
  }
  const decision = decisions.find((item) => item.attemptId === attemptId);
  if (decision && times.decidedAt) {
    const label = {
      accepted: work.mode === 'demo' ? '演示已确认' : '已验收',
      rejected: '已退回',
      retained: '已保留原稿',
    }[decision.state];
    add(times.decisionOrder ? times.decisionOrder * 2 : 3, times.decidedAt, label, {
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
const snapshotKeys = new Set<keyof HandoffSnapshot>([
  'v',
  'workId',
  'attemptId',
  'attemptNumber',
  'revision',
  'mode',
  'state',
  'goal',
  'instruction',
  'requirements',
  'nextRequirements',
  'once',
  'parentRunId',
  'parentVersion',
  'decisions',
  'references',
]);
function validSnapshot(pack: Handoff) {
  const s = pack?.snapshot;
  if (
    !s ||
    Object.keys(pack).length !== 3 ||
    !Object.keys(s).every((name) => snapshotKeys.has(name as keyof HandoffSnapshot)) ||
    s.v !== 1 ||
    !validId(s.workId) ||
    !validId(s.attemptId) ||
    !Number.isSafeInteger(s.revision) ||
    s.revision < 1 ||
    !['codex', 'demo'].includes(s.mode) ||
    !states.includes(s.state) ||
    typeof s.goal !== 'string' ||
    !s.goal.trim() ||
    typeof s.instruction !== 'string' ||
    !s.instruction.trim() ||
    (s.requirements !== undefined && typeof s.requirements !== 'string') ||
    (s.nextRequirements !== undefined && typeof s.nextRequirements !== 'string') ||
    (s.parentRunId !== undefined && !validId(s.parentRunId)) ||
    (s.once !== undefined && s.once !== true) ||
    !Array.isArray(s.decisions) ||
    !s.decisions.every(
      (d) =>
        validId(d?.attemptId) &&
        Object.keys(d).length === 2 &&
        ['accepted', 'retained', 'rejected'].includes(d.state),
    ) ||
    new Set(s.decisions.map((d) => d.attemptId)).size !== s.decisions.length ||
    !Array.isArray(s.references) ||
    s.references.length > 1 ||
    !pack.results ||
    typeof pack.results !== 'object' ||
    Array.isArray(pack.results) ||
    Object.keys(pack.results).length !== s.references.length
  )
    return false;
  const decision = s.decisions.find((d) => d.attemptId === s.attemptId);
  if (decision && decision !== s.decisions.at(-1)) return false;
  if (decision ? decision.state !== s.state : ['accepted', 'retained', 'rejected'].includes(s.state))
    return false;
  const priorDecisions = s.decisions.length - (decision ? 1 : 0);
  if (
    s.attemptNumber !== undefined &&
    (!Number.isSafeInteger(s.attemptNumber) || s.attemptNumber <= priorDecisions)
  )
    return false;
  const beforeParent = s.decisions.findIndex((d) => d.attemptId === s.parentRunId);
  if (s.parentRunId !== undefined && (beforeParent < 0 || s.parentRunId === s.attemptId)) return false;
  if (
    s.parentVersion !== undefined &&
    (beforeParent < 0 ||
      s.attemptNumber === undefined ||
      !Number.isSafeInteger(s.parentVersion) ||
      s.parentVersion <= beforeParent ||
      s.attemptNumber - s.parentVersion < priorDecisions - beforeParent)
  )
    return false;
  if (s.references.length) {
    const ref = s.references[0]!;
    if (
      ref?.id !== s.attemptId ||
      Object.keys(ref).length !== 4 ||
      ref.workId !== s.workId ||
      ref.attemptId !== s.attemptId ||
      typeof ref.title !== 'string' ||
      !Object.hasOwn(pack.results, ref.id)
    )
      return false;
    if (s.mode === 'codex' && s.state !== 'accepted') return false;
    const result = readableResult({
      result: pack.results[ref.id]!,
      state: s.state,
      delivery: s.mode === 'demo' ? 'preview' : 'matched',
    });
    if (
      !result ||
      Object.keys(result).length !== 2 ||
      result.outputs.some((file) => Object.keys(file).length !== 3)
    )
      return false;
  }
  return true;
}

const commonFields = new Set(['v', 'id', 'workId', 'attemptId', 'seq', 'at', 'kind', 'source', 'summary']);

function validEvent(fact: HandoffFact, seen: Map<string, HandoffFact>) {
  const only = (...keys: string[]) =>
    Object.keys(fact).every((key) => commonFields.has(key) || keys.includes(key));
  switch (fact.kind) {
    case 'attempt.started':
      return only('ref') && !seen.size && fact.source === 'workbench' && fact.ref === fact.attemptId;
    case 'milestone':
      return only() && fact.source === 'agent';
    case 'result.sealed':
      return only('ref') && fact.source === 'executor' && fact.ref === fact.attemptId;
    case 'review.decided':
      return (
        only('ref', 'resultRef', 'outcome') &&
        fact.source === 'workbench' &&
        validId(fact.ref) &&
        fact.resultRef === fact.attemptId &&
        ['accepted', 'rejected', 'retained'].includes(fact.outcome)
      );
    case 'execution.ended':
      return (
        only('outcome', 'resources') &&
        fact.source === 'executor' &&
        ['success', 'cancelled', 'failed', 'interrupted'].includes(fact.outcome) &&
        ['released', 'held', 'unknown'].includes(fact.resources)
      );
    case 'question.opened':
    case 'permission.opened':
      return (
        only('ref', 'blocking') &&
        fact.source === 'adapter' &&
        validId(fact.ref) &&
        typeof fact.blocking === 'boolean'
      );
    case 'question.closed':
    case 'permission.closed': {
      const opened = seen.get(fact.replyTo);
      if (
        !only('ref', 'replyTo', 'outcome') ||
        fact.source !== 'adapter' ||
        !opened ||
        !('ref' in opened) ||
        opened.ref !== fact.ref
      )
        return false;
      return fact.kind === 'question.closed'
        ? opened.kind === 'question.opened' && ['answered', 'expired', 'withdrawn'].includes(fact.outcome)
        : opened.kind === 'permission.opened' &&
            ['allowed', 'denied', 'expired', 'withdrawn'].includes(fact.outcome);
    }
    default:
      return false;
  }
}

export function orderedTrace(pack: Handoff) {
  if (!Array.isArray(pack.trace)) return;
  const { workId, attemptId, state, mode, references } = pack.snapshot;
  if (!pack.trace.length) return references.length ? undefined : [];
  const seen = new Map<string, HandoffFact>();
  const facts: HandoffFact[] = [];
  const requests = new Map<string, string | null>();
  let sealed = false,
    ended = false,
    decided = false;
  for (const fact of pack.trace) {
    if (
      fact?.v !== 1 ||
      !validId(fact.id) ||
      fact.attemptId !== attemptId ||
      fact.workId !== workId ||
      !Number.isSafeInteger(fact.seq) ||
      typeof fact.at !== 'string' ||
      !/^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(fact.at) ||
      !Number.isFinite(Date.parse(fact.at)) ||
      new Date(fact.at.slice(0, 10)).toISOString().slice(0, 10) !== fact.at.slice(0, 10) ||
      typeof fact.summary !== 'string' ||
      !fact.summary.trim() ||
      fact.summary.length > 180
    )
      return;
    const old = seen.get(fact.id);
    if (old) {
      if (!isDeepStrictEqual(old, fact)) return;
      continue;
    }
    if (fact.seq <= (facts.at(-1)?.seq ?? 0) || !validEvent(fact, seen)) return;
    if (decided) return;
    if (fact.kind === 'question.opened' || fact.kind === 'permission.opened') {
      if (ended || requests.has(fact.ref)) return;
      requests.set(fact.ref, fact.id);
    }
    if (fact.kind === 'question.closed' || fact.kind === 'permission.closed') {
      if (requests.get(fact.ref) !== fact.replyTo) return;
      requests.set(fact.ref, null);
    }
    if (fact.kind === 'result.sealed') {
      if (sealed || ended || mode !== 'codex') return;
      sealed = true;
    }
    if (fact.kind === 'execution.ended') {
      if (ended || state === 'running') return;
      if (fact.outcome === 'success') {
        if (['failed', 'interrupted', 'cancelled'].includes(state) || fact.resources !== 'released') return;
      } else if (fact.outcome !== state) return;
      ended = true;
    }
    if (fact.kind === 'review.decided') {
      if (fact.outcome !== state || (mode === 'codex' && !sealed)) return;
      decided = true;
    }
    seen.set(fact.id, fact);
    facts.push(fact);
  }
  if (mode === 'codex' && references.length && !sealed) return;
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
