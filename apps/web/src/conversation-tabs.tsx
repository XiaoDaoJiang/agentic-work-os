import React, { useState, useLayoutEffect } from 'react';
import type { Conversation } from '../../server/src/work-contract';

export const label = (chat: Conversation) => (chat.project || '未归入项目') + ' · ' + chat.title;
export const dragType = 'application/x-awos-conversation';

export function read(key: string) {
  try {
    return localStorage.getItem('awos.chat.' + key) ?? '';
  } catch {
    return '';
  }
}
export function save(key: string, value: string) {
  try {
    localStorage.setItem('awos.chat.' + key, value);
  } catch {
    window.dispatchEvent(new Event('chat-storage-error'));
  }
}

export function useReadingPosition(id: string) {
  const history = React.useRef<HTMLDivElement>(null);
  const draft = React.useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const input = draft.current!;
    const [start, end] = read('cursor.' + id)
      .split(',')
      .map(Number);
    input.setSelectionRange(start || 0, end || 0);
    history.current!.scrollTop = Number(read('scroll.' + id));
  }, [id]);
  return {
    history: {
      ref: history,
      onScroll: (e: React.UIEvent<HTMLDivElement>) => save('scroll.' + id, String(e.currentTarget.scrollTop)),
    },
    draft: {
      ref: draft,
      onSelect: (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
        const el = e.currentTarget;
        save('cursor.' + id, [el.selectionStart, el.selectionEnd].join(','));
      },
    },
  };
}

export function useConversationTabs(
  id: string,
  chats: Conversation[] | undefined,
  open: (id: string) => void,
) {
  const [groups, setGroups] = useState(() =>
    read('tabs')
      .split('|')
      .filter(Boolean)
      .map((item) => item.split(',').slice(0, 2)),
  );
  const [focus, setFocus] = useState('');
  const [failed, setFailed] = useState(false);
  const current = chats?.find((chat) => chat.id === id);
  const active = groups.find((group) => group.includes(id)) ?? [id];
  const [left, right] = active;
  const [widths, setWidths] = useState<Record<string, number>>({});
  const width = widths[left!] ?? Math.min(65, Math.max(35, Number(read('width.' + left)) || 50));
  const [previous, setPrevious] = useState(id);
  if (previous !== id) {
    setPrevious(id);
    setFocus('');
  }
  if (current && !groups.some((group) => group.includes(id))) setGroups([...groups, [id]]);
  useLayoutEffect(() => {
    const warn = () => setFailed(true);
    window.addEventListener('chat-storage-error', warn);
    return () => window.removeEventListener('chat-storage-error', warn);
  }, []);
  useLayoutEffect(() => {
    save('tabs', groups.map((group) => group.join(',')).join('|'));
  }, [groups]);
  function change(next: string[][]) {
    setGroups(next);
    setFocus('');
  }
  function beside(target: string) {
    if (!current || active.includes(target) || !chats?.some((chat) => chat.id === target)) return;
    change([
      ...groups
        .map((group) => group.filter((key) => key !== id && key !== target))
        .filter((group) => group.length),
      [id, target],
    ]);
  }
  function title(key: string) {
    const chat = chats?.find((item) => item.id === key);
    return chat ? label(chat) : '会话不可用';
  }
  const toolbar = (
    <div className="conversation-tabs">
      {groups.map((group) => (
        <button
          className="nav-item"
          key={group.join()}
          aria-label={'切换到 ' + group.map(title).join(' / ')}
          aria-pressed={group.includes(id)}
          onClick={() => open(group[0]!)}
        >
          {group.map(title).join(' / ')}
        </button>
      ))}
      {current && (
        <button className="nav-item" onClick={() => open('new')}>
          关闭视图
        </button>
      )}
      {right && !focus && (
        <label>
          左栏宽度
          <input
            type="range"
            min="35"
            max="65"
            step="5"
            value={width}
            onChange={(e) => {
              setWidths({ ...widths, [left!]: +e.target.value });
              save('width.' + left, e.target.value);
            }}
          />
        </label>
      )}
      {failed && <p role="alert">浏览器无法保存对话布局，重开后可能需要重新排列。</p>}
    </div>
  );
  return {
    toolbar,
    remove: (key: string) => {
      change(groups.map((group) => group.filter((item) => item !== key)).filter((group) => group.length));
      if (id === key) open(active.find((item) => item !== key) ?? 'new');
    },
    reveal: (key: string) => {
      setFocus('');
      if (!active.includes(key)) open(key);
    },
    beside: current && !right ? beside : undefined,
    active,
    focus,
    width,
    controls: (key: string) =>
      right && (
        <>
          <button className="nav-item" onClick={() => setFocus(focus ? '' : key)}>
            {focus ? '恢复并排' : '聚焦'}
          </button>
          <button
            className="nav-item"
            onClick={() => {
              change(
                groups.flatMap((group) => (group === active ? active.map((value) => [value]) : [group])),
              );
              open(key);
            }}
          >
            拆为独立标签
          </button>
        </>
      ),
  };
}
