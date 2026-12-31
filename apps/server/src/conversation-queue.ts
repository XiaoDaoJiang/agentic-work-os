import { ApiError } from './contracts.js';
import type { Conversation, DraftQuote, ErasedQuote } from './work-contract.js';

export function canAdvance(result: unknown, quotes: (DraftQuote | ErasedQuote)[] = []) {
  return (
    result === 'completed' &&
    quotes.every((q) => q.sourceStatus === 'current' || q.sourceStatus === 'updated')
  );
}

export function advanceDemo(chat: Conversation, result: unknown) {
  if (!chat.runState) throw new ApiError(409, 'NO_RUN', '演示轮已结束。');
  if (result === 'failed' || result === 'approval' || result === 'stopped') {
    chat.runState = result;
    return;
  }
  if (result !== 'completed') throw new ApiError(400, 'UNKNOWN_RESULT', '请核对本轮状态。');
  const next = chat.queue?.find((q) => q.state === 'pending');
  if (!next) {
    delete chat.runState;
    return;
  }
  if (!canAdvance(result, next.quotes)) {
    chat.runState = 'blocked';
    return;
  }
  next.state = 'submitted';
  const { id, text, quotes, submissionId, submittedRevision } = next;
  chat.turns.push({
    id,
    text,
    quotes,
    submissionId,
    submittedRevision,
    reply: '演示 · 已记下要求，未读取目录、未执行、未发送。',
  });
  chat.runState = 'busy';
}

export function deleteExcerpt(chat: Conversation, quoteId: unknown) {
  let found = false;
  for (const record of [...chat.turns, ...(chat.queue ?? [])]) {
    if (!record.quotes) continue;
    for (const [index, quote] of record.quotes.entries()) {
      if (quote.id !== quoteId || quote.sourceStatus === 'erased' || !quote.excerpt) continue;
      const { id, targetId, targetTurnId } = quote;
      if (targetId !== chat.id || targetTurnId !== record.id) continue;
      record.quotes[index] = { id, targetId, targetTurnId, sourceStatus: 'erased' };
      found = true;
    }
  }
  if (!found) throw new ApiError(400, 'NO_EXCERPT', '找不到这条已保存的摘录。');
}
