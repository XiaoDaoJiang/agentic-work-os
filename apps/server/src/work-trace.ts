import { ApiError } from './contracts.js';
import type { Handoff, HandoffFact, WorkActivity, WorkTrace } from './work-contract.js';
import { orderedTrace } from './work-handoff.js';

export type TraceObserver = (
  activity: Pick<WorkActivity, 'kind' | 'durationMs'> & { attemptId: string },
) => void;

function activity(kind: WorkActivity['kind'], start?: HandoffFact, end?: HandoffFact): WorkActivity {
  const elapsed = start && end ? Date.parse(end.at) - Date.parse(start.at) : null;
  return {
    kind,
    startEventId: start?.id ?? null,
    endEventId: end?.id ?? null,
    durationMs: elapsed !== null && elapsed >= 0 ? elapsed : null,
  };
}

export function projectWorkTrace(pack: Handoff, requestId?: string, readableParent?: string): WorkTrace {
  const { workId, attemptId, parentRunId, mode } = pack.snapshot;
  const events = orderedTrace(pack);
  if (!events) throw new ApiError(409, 'WORK_TRACE_CONFLICT', '工作记录存在冲突，无法核实这次尝试。');
  const links: WorkTrace['links'] = [];
  const activities: WorkActivity[] = [];
  let unavailable = 0;
  const replies = new Map<string, HandoffFact>();
  const decision = events.find((event) => event.kind === 'review.decided');
  for (const event of events) {
    const eventId = event.id;
    if (event.kind === 'attempt.started') {
      if (requestId) links.push({ kind: 'requestedBy', eventId, requestId });
      else unavailable++;
      if (parentRunId) {
        if (parentRunId !== attemptId && parentRunId === readableParent)
          links.push({ kind: 'revisedFrom', eventId, workId, attemptId: parentRunId });
        else unavailable++;
      }
    } else if (event.kind === 'question.closed' || event.kind === 'permission.closed') {
      replies.set(event.replyTo, event);
      links.push({ kind: 'replyTo', eventId, targetEventId: event.replyTo });
    } else if (event.kind === 'review.decided') {
      links.push({ kind: 'decisionOn', eventId, workId, attemptId: event.resultRef });
    }
  }
  for (const event of events) {
    if (event.kind === 'question.opened' || event.kind === 'permission.opened') {
      const kind = event.kind === 'question.opened' ? 'question' : 'permission';
      activities.push(activity(kind, event, replies.get(event.id)));
    } else if (event.kind === 'execution.ended') {
      // v1 的 attempt.started 只证明受理。执行前中断也会留下终态。
      if (mode === 'demo' || event.outcome === 'success')
        activities.push(activity(mode === 'demo' ? 'demo' : 'execution', undefined, event));
      if (event.outcome === 'success') activities.push(activity('review', event, decision));
    }
  }
  return { workId, attemptId, events, links, activities, unavailable };
}
