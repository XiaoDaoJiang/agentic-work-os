import type { Conversation } from './work-contract.js';

export function forgetSource(chat: Conversation, id: string) {
  let changed = false;
  if (chat.parentId === id) {
    delete chat.parentId;
    changed = true;
  }
  for (const quote of chat.draftQuotes ?? []) {
    if (quote.sourceId !== id) continue;
    quote.excerpt = '';
    quote.sourceStatus = 'deleted';
    changed = true;
  }
  for (const record of [...chat.turns, ...(chat.queue ?? [])]) {
    for (const quote of record.quotes ?? []) {
      if (quote.sourceStatus === 'erased' || quote.sourceId !== id) continue;
      quote.sourceStatus = 'deleted';
      changed = true;
    }
  }
  return changed;
}
