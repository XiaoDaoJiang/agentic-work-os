import React from 'react';
import { json } from './studio-request';
import type { Conversation, SubmittedQuote } from '../../server/src/work-contract';

import { type Routing, matchesQuote, locateQuote, scopeName } from './conversation-quotes';
import { label } from './conversation-tabs';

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

export function ConversationGraph({ chat, routing }: { chat: Conversation; routing: Routing }) {
  const [unavailable, setUnavailable] = React.useState(false);
  const edges = visibleEdges(routing.chats).filter(
    ({ source, target }) => source.id === chat.id || target.id === chat.id,
  );

  async function locate(quote: Exclude<SubmittedQuote, { sourceStatus: 'erased' }>, source: boolean) {
    const chats = await json<Conversation[]>('/api/conversations').catch(() => []);
    const saved = visibleEdges(chats).find(
      ({ quote: item }) =>
        item.id === quote.id && item.targetId === quote.targetId && item.targetTurnId === quote.targetTurnId,
    )?.quote;
    if (
      !saved ||
      saved.sourceId !== quote.sourceId ||
      saved.turnId !== quote.turnId ||
      saved.version !== quote.version ||
      saved.start !== quote.start ||
      saved.end !== quote.end ||
      saved.excerpt !== quote.excerpt
    ) {
      setUnavailable(true);
      return;
    }
    routing.transfer({
      target: source ? saved.sourceId! : saved.targetId,
      locate: () => {
        if (source) {
          locateQuote(quote);
        } else {
          const details = document.getElementById('quote-' + quote.id) as HTMLDetailsElement;
          details.open = true;
          details.querySelector('summary')?.focus();
        }
      },
    });
  }

  return (
    <details className="round-graph">
      <summary>轮次图</summary>
      <div role="region" aria-label="轮次图">
        {unavailable ? (
          <p role="alert">无法核对引用，请刷新后重试。</p>
        ) : (
          <>
            {chat.turns.map((turn, index) => (
              <details key={turn.id}>
                <summary>
                  第 {index + 1} 轮 · {turn.text.slice(0, 32)}
                </summary>
                <p>{turn.text}</p>
                <p>{turn.interrupted ? '中断，未生成回复' : turn.reply || '暂无回复'}</p>
                {turn.additionalReplies?.map((reply, i) => (
                  <p key={i}>{reply}</p>
                ))}
                {turn.previews?.map((item) => (
                  <small key={item.id}>{item.name} </small>
                ))}
              </details>
            ))}
            {!edges.length && <small>暂无引用</small>}
            {edges.map(({ quote, from, to, source, target }) => (
              <details key={quote.id}>
                <summary>
                  第 {from} 轮 → 第 {to} 轮 · {scopeName[quote.scope]}{' '}
                  {quote.scope !== 'conversation' && (
                    <>
                      [{quote.start}, {quote.end})
                    </>
                  )}
                </summary>
                {source.id !== target.id && (
                  <small>
                    {label(source)} → {label(target)}
                  </small>
                )}
                <p>{quote.excerpt}</p>
                <button onClick={() => locate(quote, true)}>来源 · 定位到第 {from} 轮</button>
                <button onClick={() => locate(quote, false)}>去向 · 定位到第 {to} 轮</button>
              </details>
            ))}
          </>
        )}
      </div>
    </details>
  );
}
