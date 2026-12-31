import React, { useRef, useState } from 'react';
import type { Conversation, Turn } from '../../server/src/work-contract';

export type QuoteAction =
  | { action: 'quote'; turnId: string; scope: 'selection' | 'reply'; start: number; end: number }
  | { action: 'removeQuote'; quoteId: string };

type Controls = { save: (action: QuoteAction) => void; disabled: boolean };

export function Reply({ turn, round, save, disabled }: Controls & { turn: Turn; round: number }) {
  const reply = useRef<HTMLTextAreaElement>(null);
  const [selected, setSelected] = useState(false);
  if (turn.interrupted) return <small>演示已中断，未生成回复</small>;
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
      <button
        className="nav-item"
        disabled={disabled}
        onClick={() => {
          const field = reply.current!;
          save({
            action: 'quote',
            turnId: turn.id,
            scope: selected ? 'selection' : 'reply',
            start: selected ? field.selectionStart : 0,
            end: selected ? field.selectionEnd : turn.reply.length,
          });
        }}
      >
        {selected ? '引用选段' : '引用整条回复'}
      </button>
    </div>
  );
}

export function QuoteCards({
  chat,
  save,
  disabled,
  submitted,
}: Controls & { chat: Conversation; submitted?: Turn }) {
  return (submitted ? submitted.quotes : chat.draftQuotes)?.map((quote) => {
    const index = chat.turns.findIndex((turn) => turn.id === quote.turnId);
    const valid =
      (quote.sourceStatus === 'current' || quote.sourceStatus === 'updated') &&
      chat.turns[index]?.reply.slice(quote.start, quote.end) === quote.excerpt;
    return (
      <div key={quote.id} role="group" aria-label={submitted ? '已提交引用' : '草稿引用'}>
        <details id={'quote-' + quote.id}>
          <summary>
            {valid
              ? `${chat.project || '未归入项目'} · ${chat.title} · 第 ${index + 1} 轮 · ${quote.scope === 'selection' ? '选段' : '整条回复'} · ${quote.excerpt.slice(0, 32)}`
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
          onClick={() => {
            const reply = document.getElementById('reply-' + quote.turnId) as HTMLTextAreaElement;
            reply.focus();
            reply.setSelectionRange(quote.start, quote.end);
          }}
        >
          定位原文
        </button>
        {quote.sourceStatus === 'updated' && <small>原件已更新，沿用原选择</small>}
        {submitted ? (
          <small>演示未提供给助手 · 无收到或采用凭据</small>
        ) : (
          <button disabled={disabled} onClick={() => save({ action: 'removeQuote', quoteId: quote.id })}>
            移除
          </button>
        )}
      </div>
    );
  });
}
