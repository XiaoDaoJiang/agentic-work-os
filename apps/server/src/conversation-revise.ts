import type { Conversation, DraftQuote } from './work-contract.js';

export function peopleIn(text: string) {
  return [...new Set(Array.from(text.matchAll(/(\d+)\s*人/g), (m) => Number(m[1])))];
}

export function canStart(chat: Conversation, quote: DraftQuote) {
  return (
    quote.sourceId === chat.id &&
    quote.sourceStatus === 'current' &&
    (quote.scope === 'round' || quote.scope === 'reply') &&
    chat.turns.some((t) => t.id === quote.turnId && t.reply && !t.interrupted)
  );
}

export function revisionTerms(chat: Conversation, text: string, request: unknown) {
  const counts = peopleIn(text);
  if (request === undefined) {
    const people =
      counts.length === 1 && counts[0] && Number.isSafeInteger(counts[0]) ? counts[0] : chat.defaultPeople;
    return { people };
  }
  if (!request || typeof request !== 'object' || chat.runState) return;
  const { quoteId, people, scope } = request as Record<string, unknown>;
  const quote = chat.draftQuotes?.find((q) => q.id === quoteId);
  if (!quote || !canStart(chat, quote) || (scope !== 'once' && scope !== 'default')) return;
  if (people !== undefined && (typeof people !== 'number' || !Number.isSafeInteger(people) || people <= 0))
    return;
  if (counts.some((n) => n !== people) || (chat.defaultPeople && !people)) return;
  return { people, baseId: quote.turnId, baseQuoteId: quote.id, updateDefault: scope === 'default' };
}
