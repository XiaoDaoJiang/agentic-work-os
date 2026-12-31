import type { Conversation, Turn, DraftQuote } from './work-contract.js';
import { roundText } from './conversation-round.js';
export function matchesQuote(turn: Turn | undefined, q: DraftQuote) {
  if (!turn || turn.interrupted || q.revoked) return false;
  if (q.scope === 'round') return roundText(turn) === q.excerpt;
  if (q.scope === 'conversation') return !q.excerpt;
  return turn.reply.slice(q.start, q.end) === q.excerpt;
}

export function visibleEdges(chats: Conversation[]) {
  const byId = new Map(chats.map((chat) => [chat.id, chat]));
  return chats.flatMap((target) =>
    target.turns.flatMap((turn, index) =>
      (turn.quotes ?? []).flatMap((quote) => {
        if (quote.sourceStatus === 'erased') return [];
        const source = quote.sourceId && byId.get(quote.sourceId);
        if (
          !source ||
          quote.targetId !== target.id ||
          quote.targetTurnId !== turn.id ||
          !['current', 'updated'].includes(quote.sourceStatus ?? '')
        )
          return [];
        const i = source.turns.findIndex((item) => item.id === quote.turnId);
        if (i < 0 || !matchesQuote(source.turns[i], quote)) return [];
        return [{ quote, source, target, from: i + 1, to: index + 1 }];
      }),
    ),
  );
}

export type Edge = ReturnType<typeof visibleEdges>[number];

export function exchanges(edges: Edge[], chatId: string) {
  const groups = new Map<string, Edge[]>();
  for (const edge of edges) {
    const { source, target } = edge;
    if (source.id === target.id || (source.id !== chatId && target.id !== chatId)) continue;
    const key = JSON.stringify([source.id, target.id]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(edge);
  }
  return [...groups.values()];
}

export function trace(edges: Edge[], turnId: string, direction: 'up' | 'down') {
  const paths = new Map<string, Edge[]>();
  for (const edge of edges) {
    const id = direction === 'up' ? edge.quote.targetTurnId : edge.quote.turnId;
    if (!paths.has(id)) paths.set(id, []);
    paths.get(id)!.push(edge);
  }
  const result: Edge[] = [];
  const pending = new Set([turnId]);
  for (const id of pending) {
    for (const edge of paths.get(id) ?? []) {
      result.push(edge);
      pending.add(direction === 'up' ? edge.quote.turnId : edge.quote.targetTurnId);
    }
  }
  return result;
}
