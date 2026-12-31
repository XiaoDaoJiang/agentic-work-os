import React from 'react';
import { exchanges, trace, type Edge } from '../../server/src/work-contract';
import type { Conversation, SubmittedQuote } from '../../server/src/work-contract';
import { scopeName } from './conversation-quotes';
import { label } from './conversation-tabs';

export type Props = {
  chats: Conversation[];
  edges: Edge[];
  locate: (quote: SubmittedQuote, source: boolean) => void;
};

export function RecordPath({
  edge,
  edges,
  locate,
  children,
}: Pick<Props, 'edges' | 'locate'> & { edge: Edge; children?: React.ReactNode }) {
  const [direction, setDirection] = React.useState<'up' | 'down'>();
  const { quote, from, to, destination, target } = edge;
  const rows = direction
    ? trace(edges, direction === 'up' ? quote.targetTurnId : quote.turnId, direction)
    : [edge];
  return (
    <details>
      <summary>
        第 {from} 轮 → {destination} · {target.turns[to - 1]?.text.slice(0, 32)} · {scopeName[quote.scope]}{' '}
        {quote.scope !== 'conversation' && (
          <>
            [{quote.start}, {quote.end})
          </>
        )}
      </summary>
      {children}
      <button aria-pressed={direction === 'up'} onClick={() => setDirection('up')}>
        追溯来源
      </button>
      <button aria-pressed={direction === 'down'} onClick={() => setDirection('down')}>
        查看下游
      </button>
      {direction && (
        <p role="status">
          {direction === 'up' ? '目标轮次的来源' : '来源轮次的下游'} · 仅显示可见引用，不代表因果关系
        </p>
      )}
      <ol>
        {rows.map(({ quote, source, target, from, destination }) => (
          <li key={quote.id}>
            <small>
              {label(source)} 第 {from} 轮 → {label(target)} {destination} · {scopeName[quote.scope]}{' '}
              {quote.scope !== 'conversation' && (
                <>
                  [{quote.start}, {quote.end})
                </>
              )}
            </small>
            <p>{quote.excerpt}</p>
            <button onClick={() => locate(quote, true)}>来源 · 定位到第 {from} 轮</button>
            <button onClick={() => locate(quote, false)}>去向 · 定位到{destination}</button>
          </li>
        ))}
      </ol>
    </details>
  );
}

function Session({ chat, edges, locate }: Omit<Props, 'chats'> & { chat: Conversation }) {
  const [open, setOpen] = React.useState(false);
  const groups = exchanges(edges, chat.id);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {label(chat)} · 来往引用 {groups.reduce((sum, group) => sum + group.length, 0)} 次
      </summary>
      {!groups.length && <small>暂无跨会话引用</small>}
      {open &&
        groups.map((group) => {
          const { source, target } = group[0]!;
          return (
            <details key={source.id + target.id}>
              <summary>
                {label(source)} → {label(target)} · {group.length} 次
              </summary>
              {group.map((edge) => (
                <RecordPath key={edge.quote.id} edge={edge} edges={edges} locate={locate} />
              ))}
            </details>
          );
        })}
    </details>
  );
}

export function ConversationOverview({ chats, edges, locate }: Props) {
  const [open, setOpen] = React.useState(false);
  return (
    <details className="round-graph" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>会话总览</summary>
      <div role="region" aria-label="会话总览">
        {open && chats.map((chat) => <Session key={chat.id} chat={chat} edges={edges} locate={locate} />)}
      </div>
    </details>
  );
}
