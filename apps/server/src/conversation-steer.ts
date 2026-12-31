import { ApiError } from './contracts.js';
import { canAdvance } from './conversation-queue.js';
import type { Conversation, QueuedMessage } from './work-contract.js';

export type Steer = (request: {
  method: 'turn/steer';
  id: string;
  params: { threadId: string; expectedTurnId: string; input: { type: 'text'; text: string }[] };
}) => { turnId: string } | null;

export const demoSteer: Steer = ({ params }) => ({ turnId: params.expectedTurnId });

export function steerQueued(
  chat: Conversation,
  item: QueuedMessage,
  expectedTurnId: unknown,
  steer: Steer | null,
) {
  const unavailable = new ApiError(409, 'STEER_UNAVAILABLE', '无法引导当前轮，请核对待发要求。');
  if (
    !steer ||
    chat.archived ||
    chat.runState !== 'busy' ||
    typeof expectedTurnId !== 'string' ||
    expectedTurnId !== chat.turns.at(-1)?.id ||
    !canAdvance('completed', item.quotes)
  )
    throw unavailable;

  const input: { type: 'text'; text: string }[] = [{ type: 'text', text: item.text }];
  for (const quote of item.quotes ?? []) {
    if (quote.sourceStatus !== 'erased' && quote.excerpt) input.push({ type: 'text', text: quote.excerpt });
  }
  const receipt = steer({
    method: 'turn/steer',
    id: item.id,
    params: { threadId: chat.id, expectedTurnId, input },
  });
  if (receipt?.turnId !== expectedTurnId) throw unavailable;
  item.state = 'steered';
  item.receipt = { turnId: receipt.turnId, requestId: item.id, status: 'received' };
}
