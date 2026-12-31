import { canStart } from '../../server/src/work-contract';
import React, { useRef, useState } from 'react';
import { matchesQuote } from '../../server/src/work-contract';
import { roundText } from '../../server/src/work-contract';
import type { Conversation, Turn, DraftQuote } from '../../server/src/work-contract';

import { label } from './conversation-tabs';
export const scopeName = {
  selection: '选段',
  reply: '整条回复',
  round: '一轮对话',
  conversation: '整条会话 · 按需查询',
};
export function locateQuote(q: DraftQuote) {
  if (q.scope === 'round' || q.scope === 'conversation') {
    const details = document.getElementById('round-' + q.turnId) as HTMLDetailsElement;
    if (!details) return false;
    details.open = true;
    details.querySelector('summary')?.focus();
    return true;
  }
  const reply = document.getElementById('reply-' + (q.replyId ?? q.turnId)) as HTMLTextAreaElement;
  if (!reply || reply.value.slice(q.start, q.end) !== q.excerpt) return false;
  reply.focus();
  reply.setSelectionRange(q.start, q.end);
  return true;
}

export type Transfer = { target: string } & ({ action: QuoteAction } | { locate: () => void });
export type Routing = { chats: Conversation[]; beside?: Conversation; transfer: (value: Transfer) => void };
export type QuoteAction =
  | {
      action: 'quote';
      sourceId?: string;
      excerpt?: string;
      turnId: string;
      replyId?: string;
      scope: DraftQuote['scope'];
      start: number;
      end: number;
    }
  | { action: 'queryQuote'; quoteId: string; turnId: string }
  | { action: 'revokeQuery'; quoteId: string }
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
  const [open, setOpen] = useState(false);
  return (
    <>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        更多
      </button>
      {open && (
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
      )}
    </>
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
  const [active, setActive] = useState(0);
  const [selected, setSelected] = useState(false);
  if (turn.interrupted) return <small>演示已中断，未生成回复</small>;
  function quote(target?: Conversation, scope?: 'round' | 'conversation') {
    const field = reply.current!;
    const start = selected ? field.selectionStart : 0;
    const end = selected ? field.selectionEnd : field.value.length;
    const action: QuoteAction = {
      action: 'quote',
      sourceId: chat.id,
      turnId: turn.id,
      replyId: scope ? undefined : turn.replyIds?.[active],
      scope: scope ?? (selected ? 'selection' : 'reply'),
      start,
      end,
      excerpt:
        scope === 'round' ? roundText(turn) : scope === 'conversation' ? '' : field.value.slice(start, end),
    };
    if (target) routing.transfer({ target: target.id, action });
    else save(action);
  }
  return (
    <div>
      {[turn.reply, ...(turn.additionalReplies ?? [])].map((value, index) => (
        <textarea
          key={index}
          aria-label={index ? `第 ${round} 轮第 ${index + 1} 条回复` : `第 ${round} 轮回复`}
          onFocus={() => {
            setActive(index);
            if (active !== index) setSelected(false);
          }}
          id={'reply-' + (turn.replyIds?.[index] ?? turn.id)}
          readOnly
          ref={active === index ? reply : undefined}
          value={value}
          onKeyDown={(event) => {
            const field = event.currentTarget;
            const { selectionStart: start, selectionEnd: end, selectionDirection } = field;
            const backwards = selectionDirection === 'backward';
            const caret = backwards ? start : end;
            if (event.ctrlKey && !event.shiftKey && (event.key === 'End' || event.key === 'Home')) {
              event.preventDefault();
              const position = event.key === 'End' ? value.length : 0;
              field.setSelectionRange(position, position);
              setSelected(false);
              return;
            }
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
            const next = Math.max(0, Math.min(value.length, caret + (event.key === 'ArrowLeft' ? -1 : 1)));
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
      ))}
      <button className="nav-item" disabled={disabled} onClick={() => quote()}>
        {selected ? '引用选段' : '引用整条回复'}
      </button>
      <details id={'round-' + turn.id}>
        <summary>更多引用范围</summary>
        <p style={{ whiteSpace: 'pre-wrap' }}>{roundText(turn)}</p>
        <p>整轮仅带以上文字。查询入口不复制全文，按轮取材时重新核权并单独留存。</p>
        <button disabled={disabled} onClick={() => quote(undefined, 'round')}>
          引用整轮
        </button>
        <button disabled={disabled} onClick={() => quote(undefined, 'conversation')}>
          添加查询入口
        </button>
        {routing.beside && (
          <>
            <button disabled={disabled} onClick={() => quote(routing.beside, 'round')}>
              整轮引用到 {label(routing.beside)}
            </button>
            <button disabled={disabled} onClick={() => quote(routing.beside, 'conversation')}>
              查询入口到 {label(routing.beside)}
            </button>
          </>
        )}
      </details>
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
  start,
  chat,
  save,
  disabled,
  submitted,
  routing,
}: Controls & { chat: Conversation; routing: Routing; start?: (id: string) => void; submitted?: Turn }) {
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
      matchesQuote(source?.turns[index], quote);
    return (
      <div key={quote.id} role="group" aria-label={submitted ? '已提交引用' : '草稿引用'}>
        {start && valid && canStart(chat, quote) && (
          <button disabled={disabled || !!chat.runState} onClick={() => start(quote.id)}>
            以这版为起点
          </button>
        )}
        <details id={'quote-' + quote.id}>
          <summary>
            {quote.revoked
              ? '查询入口已撤销'
              : valid
                ? `${label(source!)} · 第 ${index + 1} 轮 · ${scopeName[quote.scope]} · ${quote.excerpt.slice(0, 32)}`
                : quote.sourceStatus === 'deleted'
                  ? '来源会话已删除'
                  : quote.sourceStatus === 'legacy'
                    ? '旧版缺少来源锚点'
                    : '无法核对原文'}
          </summary>
          {submitted && quote.scope !== 'conversation' && (
            <small>
              当时摘录 · 由你选择 · 版本 {quote.version?.slice(0, 10)} · 范围 [{quote.start}, {quote.end})
            </small>
          )}
          {(submitted || valid) && <p style={{ whiteSpace: 'pre-wrap' }}>{quote.excerpt}</p>}
          {quote.scope === 'conversation' && valid && (
            <>
              <p>不复制全文。每次取材重新核权，目标会话独立保留所选轮次的文字。撤销后已有摘录仍保留。</p>
              {submitted && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const turnId = String(new FormData(e.currentTarget).get('turn'));
                    save({ action: 'queryQuote', quoteId: quote.id, turnId });
                  }}
                >
                  <select aria-label="取材轮次" name="turn" defaultValue={quote.turnId}>
                    {source!.turns.map((turn, i) => (
                      <option key={turn.id} disabled={turn.interrupted} value={turn.id}>
                        第 {i + 1} 轮
                      </option>
                    ))}
                  </select>
                  <button disabled={disabled}>取材并留存</button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => save({ action: 'revokeQuery', quoteId: quote.id })}
                  >
                    撤销查询入口
                  </button>
                </form>
              )}
            </>
          )}
        </details>
        <button
          disabled={!valid}
          onClick={() =>
            routing.transfer({
              target: source!.id,
              locate: () => locateQuote(quote),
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
