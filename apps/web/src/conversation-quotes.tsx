import React, { useRef, useState } from 'react';
import type { Conversation, Turn } from '../../server/src/work-contract';

import { label } from './conversation-tabs';
export type Transfer = { target: string } & ({ action: QuoteAction } | { locate: () => void });
export type Routing = { chats: Conversation[]; beside?: Conversation; transfer: (value: Transfer) => void };
export type QuoteAction =
  | {
      action: 'quote';
      sourceId?: string;
      excerpt?: string;
      turnId: string;
      scope: 'selection' | 'reply';
      start: number;
      end: number;
    }
  | { action: 'removeQuote'; quoteId: string }
  | DeleteAction;

export type DeleteAction = { action: 'deleteExcerpt'; quoteId: string };

export function ExcerptMenu({
  quoteId,
  disabled,
  save,
}: {
  quoteId: string;
  disabled: boolean;
  save: (action: DeleteAction) => void;
}) {
  return (
    <details>
      <summary>更多</summary>
      <button
        disabled={disabled}
        onClick={() => {
          if (
            window.confirm(
              '删除本条摘录？文字无法恢复，只保留引用记录。依赖它的待发消息会暂停。原文、其他会话和外部副本不受影响。',
            )
          )
            save({ action: 'deleteExcerpt', quoteId });
        }}
      >
        删除摘录
      </button>
    </details>
  );
}

type Controls = { save: (action: QuoteAction) => void; disabled: boolean };

export function Reply({
  chat,
  routing,
  turn,
  round,
  save,
  disabled,
}: Controls & { chat: Conversation; routing: Routing; turn: Turn; round: number }) {
  const picker = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const matches = routing.chats.filter(
    (c) => c.id !== chat.id && label(c).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const reply = useRef<HTMLTextAreaElement>(null);
  const [selected, setSelected] = useState(false);
  if (turn.interrupted) return <small>演示已中断，未生成回复</small>;
  function quote(target?: Conversation) {
    const field = reply.current!;
    const start = selected ? field.selectionStart : 0;
    const end = selected ? field.selectionEnd : turn.reply.length;
    const action: QuoteAction = {
      action: 'quote',
      sourceId: chat.id,
      turnId: turn.id,
      scope: selected ? 'selection' : 'reply',
      start,
      end,
      excerpt: turn.reply.slice(start, end),
    };
    if (target) routing.transfer({ target: target.id, action });
    else save(action);
  }
  return (
    <div>
      <textarea
        aria-label={`第 ${round} 轮回复`}
        id={'reply-' + turn.id}
        readOnly
        ref={reply}
        value={turn.reply}
        onKeyDown={(event) => {
          const field = event.currentTarget;
          const { selectionStart: start, selectionEnd: end, selectionDirection } = field;
          const backwards = selectionDirection === 'backward';
          const caret = backwards ? start : end;
          if (event.key === 'Escape') {
            field.setSelectionRange(caret, caret);
            setSelected(false);
            return;
          }
          if (
            !['ArrowLeft', 'ArrowRight'].includes(event.key) ||
            event.ctrlKey ||
            event.altKey ||
            event.metaKey
          )
            return;
          event.preventDefault();
          const next = Math.max(0, Math.min(turn.reply.length, caret + (event.key === 'ArrowLeft' ? -1 : 1)));
          const anchor = event.shiftKey ? (backwards ? end : start) : next;
          field.setSelectionRange(
            Math.min(anchor, next),
            Math.max(anchor, next),
            next < anchor ? 'backward' : 'forward',
          );
          setSelected(anchor !== next);
        }}
        onSelect={({ currentTarget: field }) => setSelected(field.selectionStart !== field.selectionEnd)}
      />
      <button className="nav-item" disabled={disabled} onClick={() => quote()}>
        {selected ? '引用选段' : '引用整条回复'}
      </button>
      {routing.beside && (
        <button disabled={disabled} onClick={() => quote(routing.beside)}>
          引用到 {label(routing.beside)}
        </button>
      )}
      {routing.chats.length > 1 && (
        <>
          <button
            disabled={disabled}
            onClick={() => {
              setQuery('');
              picker.current?.showModal();
            }}
          >
            搜索其他会话
          </button>
          <dialog ref={picker} aria-label="引用到其他会话">
            <input
              aria-label="搜索项目或会话"
              placeholder="搜索项目或会话"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {matches.map((target) => (
              <button
                key={target.id}
                className="nav-item"
                onClick={() => {
                  picker.current?.close();
                  quote(target);
                }}
              >
                {label(target)}
              </button>
            ))}
            {!matches.length && <p>没有匹配的会话</p>}
            <button onClick={() => picker.current?.close()}>取消</button>
          </dialog>
        </>
      )}
    </div>
  );
}

export function QuoteCards({
  chat,
  save,
  disabled,
  submitted,
  routing,
}: Controls & { chat: Conversation; routing: Routing; submitted?: Turn }) {
  return (submitted ? submitted.quotes : chat.draftQuotes)?.map((quote) => {
    if (quote.sourceStatus === 'erased')
      return (
        <div key={quote.id} role="group" aria-label="已提交引用">
          摘录已删除
        </div>
      );
    const source = routing.chats.find((item) => item.id === quote.sourceId);
    const index = source?.turns.findIndex((turn) => turn.id === quote.turnId) ?? -1;
    const valid =
      (quote.sourceStatus === 'current' || quote.sourceStatus === 'updated') &&
      source?.turns[index]?.reply.slice(quote.start, quote.end) === quote.excerpt;
    return (
      <div key={quote.id} role="group" aria-label={submitted ? '已提交引用' : '草稿引用'}>
        <details id={'quote-' + quote.id}>
          <summary>
            {valid
              ? `${label(source!)} · 第 ${index + 1} 轮 · ${quote.scope === 'selection' ? '选段' : '整条回复'} · ${quote.excerpt.slice(0, 32)}`
              : quote.sourceStatus === 'legacy'
                ? '旧版缺少来源锚点'
                : '无法核对原文'}
          </summary>
          {submitted && (
            <small>
              当时摘录 · 由你选择 · 版本 {quote.version?.slice(0, 10)} · 范围 [{quote.start}, {quote.end})
            </small>
          )}
          {(submitted || valid) && <p>{quote.excerpt}</p>}
        </details>
        <button
          disabled={!valid}
          onClick={() =>
            routing.transfer({
              target: source!.id,
              locate: () => {
                const reply = document.getElementById('reply-' + quote.turnId) as HTMLTextAreaElement;
                reply.focus();
                reply.setSelectionRange(quote.start, quote.end);
              },
            })
          }
        >
          定位原文
        </button>
        {quote.sourceStatus === 'updated' && <small>原件已更新，沿用原选择</small>}
        {submitted ? (
          <>
            <small>演示未提供给助手 · 无收到或采用凭据</small>
            {quote.excerpt && 'targetId' in quote && quote.targetId === chat.id && (
              <ExcerptMenu quoteId={quote.id} save={save} disabled={disabled} />
            )}
          </>
        ) : (
          <button disabled={disabled} onClick={() => save({ action: 'removeQuote', quoteId: quote.id })}>
            移除
          </button>
        )}
      </div>
    );
  });
}
