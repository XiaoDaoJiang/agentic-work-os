import React, { useEffect, useRef, useState } from 'react';
import type { Conversation } from '../../server/src/work-contract';
import { json, post } from './studio-request';
import './conversations.css';
import { QuoteCards, Reply, type QuoteAction } from './conversation-quotes';

const endpoint = '/api/conversations';
const label = (chat: Conversation) => (chat.project || '未归入项目') + ' · ' + chat.title;

export function ConversationList({
  chats,
  id,
  open,
}: {
  chats: Conversation[];
  id: string;
  open: (id: string) => void;
}) {
  return (
    <nav aria-label="项目对话">
      {chats.map((chat) => (
        <button
          className="nav-item"
          key={chat.id}
          aria-current={chat.id === id ? 'page' : undefined}
          onClick={() => open(chat.id)}
        >
          {label(chat)}
        </button>
      ))}
    </nav>
  );
}

export function ConversationPane({
  chat,
  update,
}: {
  chat: Conversation;
  update: (value: Conversation) => void;
}) {
  const [text, setText] = useState(chat.draft);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const last = useRef(Promise.resolve(chat));
  function save(action: 'draft' | 'submit' | QuoteAction, value = text) {
    setPending(true);
    if (action === 'submit') setBusy(true);
    const request = last.current.then(({ id, revision }) =>
      post<Conversation>(endpoint, {
        ...(typeof action === 'string' ? { action } : action),
        id,
        revision,
        text: value,
      }),
    );
    last.current = request;
    request
      .then(
        (saved) => {
          update(saved);
          if (action === 'submit') setText('');
        },
        (reason) => setError(reason.message + ' 请复制保留输入后刷新核对。'),
      )
      .finally(() => {
        if (last.current === request) {
          setBusy(false);
          setPending(false);
        }
      });
  }
  return (
    <section aria-label={label(chat)}>
      <h2>{label(chat)}</h2>
      {chat.turns.map((turn, index) => (
        <article key={turn.id}>
          <small>第 {index + 1} 轮</small>
          <p>{turn.text}</p>
          <Reply turn={turn} round={index + 1} save={save} disabled={busy || !!error} />
        </article>
      ))}
      <QuoteCards chat={chat} save={save} disabled={busy || !!error} />
      <textarea
        aria-label="对话要求"
        rows={4}
        maxLength={12000}
        placeholder="想解决什么问题？"
        value={text}
        readOnly={busy}
        onChange={(event) => {
          setText(event.target.value);
          save('draft', event.target.value);
        }}
      />
      {!!chat.draftQuotes?.length && <p>引用仅保存在草稿中。移除引用后可提交演示。</p>}
      <p>仅保存在本机。访问目录、写文件或执行前需另行授权。</p>
      <button
        className="nav-item"
        disabled={busy || !!error || !text.trim() || !!chat.draftQuotes?.length}
        onClick={() => save('submit', text)}
      >
        提交演示
      </button>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <small role="status">
          {pending ? '保存中…' : chat.draft || chat.draftQuotes?.length ? '草稿已保存' : ''}
        </small>
      )}
    </section>
  );
}

export function ConversationWorkspace({
  id,
  projects,
  navigate,
}: {
  id: string;
  projects: string[];
  navigate: (href: string) => boolean;
}) {
  const [chats, setChats] = useState<Conversation[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    json<Conversation[]>(endpoint).then(setChats, (reason) => setError(reason.message));
  }, []);
  if (!chats) return error ? <p role="alert">{error}</p> : <p>正在读取对话…</p>;
  const current = chats.find((chat) => chat.id === id);
  const names = new Set([...projects, ...chats.map((chat) => chat.project)].filter(Boolean));
  const open = (key: string) => navigate('/?conversation=' + encodeURIComponent(key));
  return (
    <div className="conversation-workspace">
      <ConversationList chats={chats} id={id} open={open} />
      {id === 'new' ? (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const project = new FormData(event.currentTarget).get('project');
            setBusy(true);
            setError('');
            try {
              const chat = await post<Conversation>(endpoint, { action: 'create', project });
              setChats((items) => [chat, ...items!]);
              open(chat.id);
            } catch (reason) {
              setError((reason as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2>新对话</h2>
          <label>
            所属项目
            <input
              name="project"
              list="conversation-projects"
              maxLength={120}
              placeholder="选择或输入项目，也可留空"
            />
          </label>
          <datalist id="conversation-projects">
            {[...names].map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <p>可先记下问题，无需选择目录。</p>
          <button className="nav-item" disabled={busy}>
            开始对话
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      ) : current ? (
        <ConversationPane
          key={id}
          chat={current}
          update={(saved) => setChats((items) => items!.map((item) => (item.id === saved.id ? saved : item)))}
        />
      ) : (
        <p role="alert">找不到这条对话，请从列表重新选择。</p>
      )}
    </div>
  );
}
