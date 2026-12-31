import { createHash } from 'node:crypto';
import type { Conversation, DraftQuote } from './work-contract.js';

export function version(reply: string) {
  return createHash('sha256').update(reply).digest('hex');
}

export function checkQuote(quote: DraftQuote, readableSource?: Conversation) {
  if (!quote.sourceId || !quote.turnId || !quote.version || !quote.selectedBy) return 'legacy';
  if (!readableSource || readableSource.id !== quote.sourceId) return 'unavailable';
  const turn = readableSource.turns.find((item) => item.id === quote.turnId);
  const { start, end, scope } = quote;
  if (
    !turn ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start ||
    end > turn.reply.length ||
    turn.reply.slice(start, end) !== quote.excerpt ||
    (scope !== 'selection' && !(scope === 'reply' && start === 0 && end === turn.reply.length))
  )
    return 'unavailable';
  return version(turn.reply) === quote.version ? 'current' : 'updated';
}
