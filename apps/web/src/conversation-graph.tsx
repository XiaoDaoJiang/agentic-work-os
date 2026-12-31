import type { GraphActions } from './conversation-actions';
import { WorkGraph } from './conversation-focus';
import React from 'react';
import { json } from './studio-request';
import type { Conversation, SubmittedQuote } from '../../server/src/work-contract';

import { locateQuote, scopeName } from './conversation-quotes';
import { label } from './conversation-tabs';

import { ConversationOverview } from './conversation-overview';
import { visibleEdges } from '../../server/src/work-contract';

export function ConversationGraph({ chat, routing, created }: GraphActions & { chat: Conversation }) {
  const [unavailable, setUnavailable] = React.useState(false);
  const allEdges = visibleEdges(routing.chats);
  const edges = allEdges.filter(({ source, target }) => source.id === chat.id || target.id === chat.id);

  const locate = (quote: SubmittedQuote, source: boolean) =>
    locateRecord(routing, setUnavailable, quote, source);

  return (
    <>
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
              {edges.map(({ quote, from, destination, source, target }) => (
                <details key={quote.id}>
                  <summary>
                    第 {from} 轮 → {destination} · {scopeName[quote.scope]}{' '}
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
                  <button onClick={() => locate(quote, false)}>去向 · 定位到{destination}</button>
                </details>
              ))}
            </>
          )}
        </div>
      </details>
      {unavailable ? (
        <p role="alert">无法核对来往引用，请刷新后重试。</p>
      ) : (
        <>
          <ConversationOverview chats={routing.chats} edges={allEdges} locate={locate} />
          <WorkGraph
            routing={routing}
            created={created}
            key={chat.id}
            chat={chat}
            chats={routing.chats}
            edges={allEdges}
            locate={locate}
          />
        </>
      )}
    </>
  );
}

export async function locateRecord(
  routing: GraphActions['routing'],
  setUnavailable: (missing: boolean) => void,
  quote: SubmittedQuote,
  source: boolean,
) {
  const chats = await json<Conversation[]>('/api/conversations').catch(() => []);
  const saved = visibleEdges(chats).find(
    ({ quote: item }) =>
      item.id === quote.id && item.targetId === quote.targetId && item.targetTurnId === quote.targetTurnId,
  )?.quote;
  if (
    !saved ||
    saved.sourceId !== quote.sourceId ||
    saved.turnId !== quote.turnId ||
    saved.replyId !== quote.replyId ||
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
        if (!locateQuote(quote)) setUnavailable(true);
      } else {
        const details = document.getElementById('quote-' + quote.id);
        if (!details) return setUnavailable(true);
        if (details instanceof HTMLDetailsElement) {
          details.open = true;
          details.querySelector('summary')?.focus();
        } else details.focus();
      }
    },
  });
}
