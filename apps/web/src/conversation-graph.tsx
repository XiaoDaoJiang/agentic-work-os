import React from 'react';
import { json } from './studio-request';
import type { Conversation, SubmittedQuote } from '../../server/src/work-contract';

export function ConversationGraph({ chat }: { chat: Conversation }) {
  const [unavailable, setUnavailable] = React.useState(false);
  const edges = chat.turns.flatMap((turn, index) =>
    (turn.quotes ?? []).flatMap((quote) => {
      const source = chat.turns.findIndex((item) => item.id === quote.turnId);
      if (
        source < 0 ||
        quote.targetId !== chat.id ||
        quote.targetTurnId !== turn.id ||
        quote.sourceId !== chat.id ||
        !['current', 'updated'].includes(quote.sourceStatus ?? '')
      )
        return [];
      return [{ quote, from: source + 1, to: index + 1 }];
    }),
  );

  async function locate(quote: SubmittedQuote, source: boolean) {
    const chats = await json<Conversation[]>('/api/conversations').catch(() => []);
    const saved = chats
      .find((item) => item.id === quote.targetId)
      ?.turns.find((turn) => turn.id === quote.targetTurnId)
      ?.quotes?.find((item) => item.id === quote.id);
    if (
      !saved ||
      saved.sourceId !== quote.sourceId ||
      saved.turnId !== quote.turnId ||
      saved.version !== quote.version ||
      saved.start !== quote.start ||
      saved.end !== quote.end ||
      saved.excerpt !== quote.excerpt ||
      !['current', 'updated'].includes(saved.sourceStatus ?? '')
    ) {
      setUnavailable(true);
      return;
    }
    if (source) {
      const reply = document.getElementById('reply-' + quote.turnId) as HTMLTextAreaElement;
      reply.focus();
      reply.setSelectionRange(quote.start, quote.end);
    } else {
      const details = document.getElementById('quote-' + quote.id) as HTMLDetailsElement;
      details.open = true;
      details.querySelector('summary')?.focus();
    }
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
                {turn.previews?.map((item) => (
                  <small key={item.id}>{item.name} </small>
                ))}
              </details>
            ))}
            {!edges.length && <small>暂无引用</small>}
            {edges.map(({ quote, from, to }) => (
              <details key={quote.id}>
                <summary>
                  第 {from} 轮 → 第 {to} 轮 · {quote.scope === 'selection' ? '选段' : '整条回复'} [
                  {quote.start}, {quote.end})
                </summary>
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
