import React, { useEffect, useState } from 'react';
import type { Conversation } from '../../server/src/work-contract';
import { label, dragType } from './conversation-tabs';
import { json, post } from './studio-request';

const settings = '/api/conversation-depth';
export function ConversationList({
  chats,
  id,
  open,
  beside,
  onChange,
}: {
  chats: Conversation[];
  id: string;
  open: (key: string) => void;
  beside?: (key: string) => void;
  onChange: (chat: Conversation, created: boolean) => void;
}) {
  const [query, search] = useState('');
  const [collapsed, collapse] = useState<string[]>([]);
  const [limit, setLimit] = useState<number>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    json<number>(settings).then(setLimit, (e) => setError(e.message));
  }, []);
  const byId = new Map(chats.map((chat) => [chat.id, chat]));
  const current = byId.get(id);
  const children = new Map<string | undefined, Conversation[]>();
  for (const chat of chats) {
    const parent = byId.has(chat.parentId ?? '') ? chat.parentId : undefined;
    const group = children.get(parent) ?? [];
    group.push(chat);
    children.set(parent, group);
  }
  function path(chat: Conversation): Conversation[] {
    const parent = byId.get(chat.parentId ?? '');
    return parent ? [...path(parent), chat] : [chat];
  }
  const term = query.trim().toLowerCase();
  const visible =
    term && new Set(chats.filter((chat) => label(chat).toLowerCase().includes(term)).flatMap(path));
  async function run(change: () => Promise<void>) {
    setBusy(true);
    try {
      await change();
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function place(action: 'create' | 'move', parentId?: string) {
    void run(async () => {
      const saved = await post<Conversation>('/api/conversations', {
        action,
        id,
        parentId,
        project: current?.project,
      });
      onChange(saved, action === 'create');
      search('');
      collapse((keys) => keys.filter((key) => !path(saved).some((chat) => chat.id === key)));
    });
  }
  function rows(parent?: string): React.ReactNode {
    return children
      .get(parent)
      ?.filter((chat) => !visible || visible.has(chat))
      .map((chat) => {
        const count = children.get(chat.id)?.length ?? 0;
        const folded = !term && collapsed.includes(chat.id);
        return (
          <div
            key={chat.id}
            style={{ paddingLeft: parent ? 10 : 0, borderLeft: parent ? '1px solid var(--line)' : undefined }}
          >
            <div draggable onDragStart={(e) => e.dataTransfer.setData(dragType, chat.id)}>
              <button
                className="nav-item"
                aria-current={chat.id === id ? 'page' : undefined}
                onClick={() => {
                  setError('');
                  open(chat.id);
                }}
              >
                {label(chat)}
              </button>
              {count > 0 && (
                <button
                  disabled={!!term}
                  aria-expanded={!folded}
                  aria-label={(folded ? '展开 ' : '折叠 ') + chat.title}
                  onClick={() =>
                    collapse(folded ? collapsed.filter((key) => key !== chat.id) : [...collapsed, chat.id])
                  }
                >
                  {folded ? '▸' : '▾'} <span>{count} 个子会话</span>
                </button>
              )}
              {beside && id !== chat.id && (
                <button
                  className="nav-item"
                  aria-label={'在旁边打开 ' + label(chat)}
                  onClick={() => beside(chat.id)}
                >
                  在旁边打开
                </button>
              )}
            </div>
            {!folded && rows(chat.id)}
          </div>
        );
      });
  }
  return (
    <nav aria-label="项目对话">
      <div>
        <input
          type="search"
          aria-label="搜索会话"
          placeholder="搜索会话"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {limit !== undefined && (
          <label>
            子会话层级上限{' '}
            <select
              value={limit}
              disabled={busy}
              onChange={(e) => {
                const depth = Number(e.target.value);
                void run(async () => setLimit(await post<number>(settings, depth)));
              }}
            >
              {[0, 1, 2, 3].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        )}
        {current && (
          <>
            <p>
              {path(current)
                .map((item) => item.title)
                .join(' / ')}
            </p>
            <button disabled={busy} onClick={() => place('create', id)}>
              新建子会话
            </button>
            {current.parentId && (
              <button disabled={busy} onClick={() => place('create', current.parentId)}>
                新建同级会话
              </button>
            )}
            <form
              key={id + current.parentId}
              onSubmit={(e) => {
                e.preventDefault();
                place('move', String(new FormData(e.currentTarget).get('parent')) || undefined);
              }}
            >
              <label>
                移动到
                <select style={{ maxWidth: '100%' }} name="parent" defaultValue={current.parentId ?? ''}>
                  <option value="">主会话</option>
                  {chats
                    .filter((chat) => chat.id !== id && chat.project === current.project)
                    .map((chat) => (
                      <option key={chat.id} value={chat.id}>
                        {path(chat)
                          .map((item) => item.title)
                          .join(' / ')}
                      </option>
                    ))}
                </select>
              </label>
              <button disabled={busy}>移动会话</button>
            </form>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      {rows()}
    </nav>
  );
}
