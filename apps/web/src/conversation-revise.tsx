import React, { useState } from 'react';
import type { Conversation, Turn } from '../../server/src/work-contract';
import { revisionTerms } from '../../server/src/conversation-revise';
import { read, save } from './conversation-tabs';

export function useRevision(
  chat: Conversation,
  text: string,
  busy: boolean,
  restore: (value: string) => void,
) {
  const [draft, set] = useState<{ quoteId: string; original: string; count: string; scope: string }>();
  const quote = chat.draftQuotes?.find((q) => q.id === draft?.quoteId);
  const round = chat.turns.findIndex((t) => t.id === quote?.turnId) + 1;
  const request = draft && {
    quoteId: draft.quoteId,
    people: draft.count ? Number(draft.count) : undefined,
    scope: draft.scope,
  };
  const valid = !draft || !!revisionTerms(chat, text, request);
  return {
    request,
    valid,
    reset: () => set(undefined),
    start: draft
      ? undefined
      : (quoteId: string) => {
          const q = chat.draftQuotes?.find((q) => q.id === quoteId);
          const base = chat.turns.find((t) => t.id === q?.turnId);
          set({
            quoteId,
            original: text,
            count: String(chat.defaultPeople ?? base?.people ?? ''),
            scope: 'once',
          });
        },
    editor: draft ? (
      <fieldset disabled={busy}>
        <legend>
          {round ? '以第 ' + round + ' 次成果为起点，保留旧稿' : '起点引用已移除，请取消后重选'}
        </legend>
        <label>
          本次人数
          <input
            type="number"
            min="1"
            value={draft.count}
            onChange={(e) => set({ ...draft, count: e.target.value })}
          />
        </label>
        {(['once', 'default'] as const).map((scope) => (
          <label key={scope}>
            <input
              type="radio"
              style={{ display: 'inline', width: 'auto', marginRight: 6 }}
              name={'scope-' + chat.id}
              checked={draft.scope === scope}
              onChange={() => set({ ...draft, scope })}
            />
            {scope === 'once' ? '仅本次' : '更新默认人数'}
          </label>
        ))}
        <p>之后按 {draft.scope === 'once' ? (chat.defaultPeople ?? '未指定') : draft.count || '未指定'} 人</p>
        {!valid && round > 0 && <p role="alert">人数冲突或起点不可用，请核对要求和本次人数。</p>}
        <button
          onClick={() => {
            set(undefined);
            restore(draft.original);
          }}
        >
          取消改稿
        </button>
      </fieldset>
    ) : chat.defaultPeople ? (
      <small>默认人数 {chat.defaultPeople} 人</small>
    ) : null,
  };
}

export function CompareResults({ chat }: { chat: Conversation }) {
  const versions = chat.turns.filter(
    (t, i) => t.reply && !t.interrupted && !(chat.runState && i === chat.turns.length - 1),
  );
  const latest = [...chat.turns].reverse().find((t) => t.baseId && !t.interrupted);
  const key = 'compare.' + chat.id;
  const [choice, set] = useState(() => read(key));
  if (!latest && !choice) return null;
  const pair = choice ? choice.split(',') : [latest!.baseId!, latest!.id];
  const [left, right] = pair.map((id) => versions.find((t) => t.id === id));
  function side(name: string, index: number, turn?: Turn) {
    return (
      <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <select
          aria-label={name + '版本'}
          value={pair[index]}
          onChange={(e) => {
            const next = pair.map((id, i) => (i === index ? e.target.value : id)).join(',');
            set(next);
            save(key, next);
          }}
        >
          {!turn && <option value={pair[index]}>原稿不可读</option>}
          {versions.map((t) => (
            <option key={t.id} disabled={pair[1 - index] === t.id} value={t.id}>
              第 {chat.turns.indexOf(t) + 1} 次
            </option>
          ))}
        </select>
        {turn ? (
          <>
            <p>{turn.text}</p>
            <p>{turn.reply}</p>
            {turn.additionalReplies?.map((reply, i) => (
              <p key={i}>{reply}</p>
            ))}
          </>
        ) : (
          <p>缺少原稿或无权读取，保留原选择。</p>
        )}
      </div>
    );
  }
  return (
    <section aria-label="比较成果">
      <strong>比较成果 · 演示未验收、未交付</strong>
      {left && right && (
        <p>
          人数 {left.people ?? '未知'} 人 → {right.people ?? '未知'} 人
        </p>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
        {side('左侧', 0, left)}
        {side('右侧', 1, right)}
      </div>
    </section>
  );
}
