import { roundText, selectedReply } from './work-contract.js';
import { randomUUID, createHash } from 'node:crypto';
import type { Conversation, DraftQuote } from './work-contract.js';

export function version(reply: string) {
  return createHash('sha256').update(reply).digest('hex');
}

export function wholeQuote(
  sourceId: string,
  turn: Conversation['turns'][number],
  scope: 'round' | 'conversation',
): DraftQuote {
  const excerpt = scope === 'round' ? roundText(turn) : '';
  return {
    id: randomUUID(),
    sourceId,
    turnId: turn.id,
    scope,
    excerpt,
    start: 0,
    end: excerpt.length,
    version: version(scope === 'round' ? excerpt : sourceId),
    selectedBy: 'user',
    sourceStatus: 'current',
  };
}

export function checkQuote(quote: DraftQuote, readableSource?: Conversation) {
  if (quote.sourceStatus === 'deleted') return 'deleted';
  if (!quote.sourceId || !quote.turnId || !quote.version || !quote.selectedBy) return 'legacy';
  if (!readableSource || readableSource.id !== quote.sourceId) return 'unavailable';
  const turn = readableSource.turns.find((item) => item.id === quote.turnId);
  const { start, end, scope } = quote;
  if (scope === 'conversation')
    return turn && !quote.revoked && !quote.excerpt && quote.version === version(readableSource.id)
      ? 'current'
      : 'unavailable';
  if (scope === 'round')
    return turn && roundText(turn) === quote.excerpt && version(quote.excerpt) === quote.version
      ? 'current'
      : 'unavailable';
  const reply = turn && selectedReply(turn, quote.replyId);
  if (
    !reply ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start ||
    end > reply.length ||
    reply.slice(start, end) !== quote.excerpt ||
    (scope !== 'selection' && !(scope === 'reply' && start === 0 && end === reply.length))
  )
    return 'unavailable';
  return version(reply) === quote.version ? 'current' : 'updated';
}
