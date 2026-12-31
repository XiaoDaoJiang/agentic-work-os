import React, { useState } from 'react';
import type { Conversation } from '../../server/src/work-contract';

import { ExcerptMenu, type DeleteAction } from './conversation-quotes';

export type QueueAction =
  | DeleteAction
  | { action: 'steerQueued'; itemId: string; expectedTurnId: string }
  | { action: 'editQueued' | 'withdrawQueued'; itemId: string }
  | { action: 'demoResult'; result: string };

const labels = {
  busy: '演示忙碌中 · 新要求将按顺序排队',
  approval: '等待授权 · 队列暂停',
  failed: '本轮失败 · 队列暂停',
  stopped: '本轮已停止 · 队列暂停',
  blocked: '引用无法核对 · 请重新核对或撤回待发要求',
};

export function ConversationQueue({
  chat,
  disabled,
  save,
}: {
  chat: Conversation;
  disabled: boolean;
  save: (action: QueueAction, value?: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState('');
  const [text, setText] = useState('');
  const state = chat.runState;
  const expectedTurnId = state === 'busy' && chat.turns.at(-1)?.id;
  if (!state && !chat.queue?.length) return null;
  function result(value: string) {
    save({ action: 'demoResult', result: value }, '');
  }
  return (
    <section aria-label="待发与撤回记录">
      {state && <p role="status">{labels[state]}</p>}
      {chat.queue?.map((item) => (
        <article key={item.id}>
          <small>
            {item.state === 'steered'
              ? '演示 · 第 ' +
                (chat.turns.findIndex((t) => t.id === item.receipt?.turnId) + 1) +
                ' 轮已收到引导，未确认执行'
              : item.state === 'pending'
                ? '待发'
                : item.state === 'withdrawn'
                  ? '已撤回 · 未提供'
                  : '已转入演示轮 · 未提供'}
          </small>
          <p>{item.text}</p>
          {item.quotes?.map((q) =>
            q.sourceStatus === 'erased' ? (
              <small key={q.id}>
                {item.state === 'pending' ? '已暂停 · 摘录已删除，请撤回后重新提交' : '摘录已删除'}
              </small>
            ) : (
              <React.Fragment key={q.id}>
                <small tabIndex={-1} id={item.state === 'submitted' ? undefined : 'quote-' + q.id}>
                  {q.sourceStatus === 'updated'
                    ? '来源有更新，保留原选择'
                    : q.sourceStatus === 'current'
                      ? '已引用原选择'
                      : '引用不可用'}
                </small>
                {item.state !== 'submitted' && q.excerpt && q.targetId === chat.id && (
                  <>
                    <p>{q.excerpt}</p>
                    <ExcerptMenu quoteId={q.id} disabled={disabled || !!editing} save={save} />
                  </>
                )}
              </React.Fragment>
            ),
          )}
          {!!item.edits.length && (
            <details>
              <summary>修改记录</summary>
              {item.edits.map((previous, i) => (
                <p key={i}>{previous}</p>
              ))}
            </details>
          )}
          {item.state === 'pending' &&
            (editing === item.id ? (
              <>
                <textarea
                  aria-label="编辑待发要求"
                  maxLength={12000}
                  value={text}
                  readOnly={disabled}
                  onChange={(e) => setText(e.target.value)}
                />
                <button
                  disabled={disabled || !text.trim()}
                  onClick={() => {
                    void save({ action: 'editQueued', itemId: item.id }, text).then((saved) => {
                      if (saved) setEditing('');
                    });
                  }}
                >
                  保存修改
                </button>
                <button disabled={disabled} onClick={() => setEditing('')}>
                  取消
                </button>
              </>
            ) : (
              <>
                <button
                  disabled={disabled || !!editing}
                  onClick={() => {
                    setText(item.text);
                    setEditing(item.id);
                  }}
                >
                  编辑
                </button>
                <button
                  disabled={disabled || !!editing}
                  onClick={() => save({ action: 'withdrawQueued', itemId: item.id }, '')}
                >
                  撤回
                </button>
                {expectedTurnId && (
                  <button
                    disabled={disabled || !!editing}
                    onClick={() => save({ action: 'steerQueued', itemId: item.id, expectedTurnId }, '')}
                  >
                    转为引导
                  </button>
                )}
              </>
            ))}
        </article>
      ))}
      {state && (
        <fieldset disabled={disabled || !!editing}>
          <legend>演示控制</legend>
          <button onClick={() => result('completed')}>
            {state === 'busy' ? '模拟本轮完成' : '恢复队列'}
          </button>
          {state === 'busy' && (
            <>
              <button onClick={() => result('approval')}>模拟等待授权</button>
              <button onClick={() => result('failed')}>模拟失败</button>
              <button onClick={() => result('stopped')}>停止演示</button>
            </>
          )}
        </fieldset>
      )}
    </section>
  );
}
