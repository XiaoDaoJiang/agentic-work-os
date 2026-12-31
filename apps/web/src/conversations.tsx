import { dropTurn, draftRound } from './conversation-actions';
import { forgetSource, visibleEdges } from '../../server/src/work-contract';
import { CompareResults, useRevision } from './conversation-revise';
import { useBranch } from './conversation-branch';
import { ConversationQueue, type QueueAction } from './conversation-queue';
import React, { useEffect, useRef, useState } from 'react';
import type { Conversation } from '../../server/src/work-contract';
import { json, post } from './studio-request';
import './conversations.css';
import { ConversationGraph, locateRecord } from './conversation-graph';
import {
  scopeName,
  QuoteCards,
  Reply,
  type Transfer,
  type Routing,
  type QuoteAction,
} from './conversation-quotes';
import { Previews, PreviewSources } from './conversation-previews';

import {
  read,
  save as storeLayout,
  label,
  dragType,
  useReadingPosition,
  useConversationTabs,
} from './conversation-tabs';
const endpoint = '/api/conversations';

import { ConversationList } from './conversation-tree';

export function ConversationPane({
  chat,
  created,
  update,
  controls,
  hidden,
  retain,
  routing,
  incoming,
  consumed,
}: {
  chat: Conversation;
  routing: Routing;
  incoming?: Transfer;
  consumed: () => void;
  controls: React.ReactNode;
  hidden: boolean;
  retain: (pending: boolean) => void;
  created: (chat: Conversation) => void;
  update: (value: Conversation) => void;
}) {
  const branch = useBranch(chat, routing, created);
  const review = useRef<HTMLDialogElement>(null);
  const { chats } = routing;
  const cross = chat.draftQuotes?.some(
    (q) => chats.find((c) => c.id === q.sourceId)?.project !== chat.project,
  );
  const handled = useRef<Transfer | undefined>(undefined);
  const [demo, setDemo] = useState('');
  const position = useReadingPosition(chat.id);
  const widthKey = 'split.' + chat.id;
  const [width, resize] = useState(() => Math.max(30, Math.min(70, Number(read(widthKey)) || 50)));
  const destinations = new Map<string, React.ReactNode[]>();
  const [missing, setMissing] = useState(false);
  for (const { source, target, quote, destination } of visibleEdges(chats)) {
    if (source.id !== chat.id) continue;
    const links = destinations.get(quote.turnId) ?? [];
    links.push(
      <button key={quote.id} onClick={() => locateRecord(routing, setMissing, quote, false)}>
        查看{target.id === chat.id ? '' : label(target)}
        {destination}引用
      </button>,
    );
    destinations.set(quote.turnId, links);
  }
  const [text, setText] = useState(chat.draft);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const revise = useRevision(chat, text, busy, (value) => {
    setText(value);
    save('draft', value);
  });
  const last = useRef(Promise.resolve(chat));
  useEffect(() => {
    if (!pending && !error && chat.draft === text) last.current = Promise.resolve(chat);
  }, [chat, pending, error, text]);
  function save(action: 'draft' | 'submit' | QuoteAction | QueueAction, value = text) {
    setPending(true);
    retain(true);
    if (action !== 'draft') setBusy(true);
    const submissionId = action === 'submit' ? crypto.randomUUID() : undefined;
    const request = last.current.then(({ id, revision }) =>
      post<Conversation>(endpoint, {
        ...(typeof action === 'string' ? { action } : action),
        id,
        revision,
        text: value,
        demo: action === 'submit' ? demo : undefined,
        revise: action === 'submit' ? revise.request : undefined,
        submissionId,
      }).catch(async (error) => {
        if (!submissionId) throw error;
        const chats = await json<Conversation[]>(endpoint);
        const saved = chats.find((item) => item.id === id);
        if (
          saved &&
          [...saved.turns, ...(saved.queue ?? [])].some((item) => item.submissionId === submissionId)
        )
          return saved;
        throw error;
      }),
    );
    last.current = request;
    return request
      .then(
        (saved) => {
          update(saved);
          if (action === 'submit' || (typeof action === 'object' && action.action === 'deleteExcerpt')) {
            const channel = new BroadcastChannel('awos.preview');
            channel.postMessage(saved.id);
            channel.close();
          }
          if (last.current === request) retain(false);
          if (action === 'submit') {
            revise.reset();
            setText(saved.draft);
            setDemo('');
          }
          return true;
        },
        (reason) => {
          setError(reason.message + ' 请复制保留输入后刷新核对。');
          return false;
        },
      )
      .finally(() => {
        if (last.current === request) {
          setBusy(false);
          setPending(false);
        }
      });
  }
  useEffect(() => {
    if (!incoming || hidden || handled.current === incoming) return;
    handled.current = incoming;
    consumed();
    if ('locate' in incoming) return queueMicrotask(incoming.locate);
    if (!busy && !error) {
      save(incoming.action);
      queueMicrotask(() => position.draft.ref.current?.focus());
    } else queueMicrotask(() => setError('未加入引用，请核对目标草稿后重试。'));
  });
  return (
    <section hidden={hidden} aria-label={label(chat)}>
      <h2>{label(chat)}</h2>
      {chat.directory && (
        <small>
          演示目录 · {chat.directory}（未读取、未执行）
          {chats.some(
            (other) =>
              other.id !== chat.id &&
              other.directory === chat.directory &&
              (!other.archived || other.runState),
          ) && ' · 与其他会话共用目录，操作可能相互影响。'}
        </small>
      )}
      {missing && <p role="alert">无法核对引用，请刷新后重试。</p>}
      {branch.origin}
      {branch.preview}
      <div className="pane-controls">{controls}</div>
      <div className="chat-layout" style={{ gridTemplateColumns: width + 'fr ' + (100 - width) + 'fr' }}>
        <label>
          对话宽度
          <input
            type="range"
            min="30"
            max="70"
            step="5"
            value={width}
            onChange={(e) => {
              resize(+e.target.value);
              storeLayout(widthKey, e.target.value);
            }}
          />
        </label>
        <div className="chat-tools">
          <Previews chat={chat} />
          <ConversationGraph created={created} chat={chat} routing={routing} />
        </div>
        <div className="chat-body">
          <div aria-label="对话记录" role="group" className="conversation-history" {...position.history}>
            {chat.turns.map((turn, index) => (
              <article key={turn.id} id={'turn-' + turn.id} tabIndex={-1}>
                <small>第 {index + 1} 轮</small>
                <button
                  disabled={pending || !!error || (!!chat.runState && index === chat.turns.length - 1)}
                  onClick={() => branch.start(index + 1)}
                >
                  从这轮分支
                </button>
                <p>{turn.text}</p>
                {turn.quotes?.length ? (
                  <QuoteCards
                    routing={routing}
                    chat={chat}
                    submitted={turn}
                    save={save}
                    disabled={pending || !!error}
                  />
                ) : null}
                <Reply
                  chat={chat}
                  routing={routing}
                  turn={turn}
                  round={index + 1}
                  save={save}
                  disabled={busy || !!error}
                />
                <PreviewSources turn={turn} />
                {destinations.get(turn.id)}
              </article>
            ))}
          </div>
          <ConversationQueue chat={chat} save={save} disabled={busy || !!error} />
          <CompareResults chat={chat} />
          <QuoteCards
            start={revise.start}
            routing={routing}
            chat={chat}
            save={save}
            disabled={busy || !!error}
          />
          {revise.editor}
          <textarea
            {...position.draft}
            {...dropTurn(chats, (id) => {
              if (!busy && !error) draftRound(routing, chat.id, id);
            })}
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
          {!!chat.draftQuotes?.length && <p>提交后保留所选文字或查询入口，演示不会发送给助手。</p>}
          <p>仅保存在本机。访问目录、写文件或执行前需另行授权。</p>
          <label>
            演示成果{' '}
            <select disabled={busy || !!chat.runState} value={demo} onChange={(e) => setDemo(e.target.value)}>
              <option value="">无</option>
              <option value="multiple">同轮多回复</option>
              <option value="busy">模拟忙碌</option>
              <option value="interrupted">中断（无成果）</option>
              <option value="html">报价单</option>
              <option value="web">运行网页</option>
              <option value="audio">静音样本</option>
              <option value="media">封面与成片（同一批）</option>
            </select>
          </label>
          <button
            className="nav-item"
            disabled={
              pending ||
              !!error ||
              !revise.valid ||
              !text.trim() ||
              chat.draftQuotes?.some(
                (quote) => quote.sourceStatus !== 'current' && quote.sourceStatus !== 'updated',
              )
            }
            onClick={() => (cross ? review.current?.showModal() : save('submit', text))}
          >
            {chat.runState ? '加入队列' : '提交演示'}
          </button>
          {cross && (
            <dialog ref={review} aria-label="核对跨项目引用">
              <h3>提交到 {label(chat)}</h3>
              {chat.draftQuotes?.map((q) => {
                const source = chats.find((c) => c.id === q.sourceId);
                return (
                  source && (
                    <div key={q.id}>
                      {label(source)} · {scopeName[q.scope]}
                      <p style={{ whiteSpace: 'pre-wrap' }}>
                        {q.excerpt || '仅提供查询入口，不复制全文。每次取材重新核权并独立留存。'}
                      </p>
                    </div>
                  )
                );
              })}
              <p>仅保留以上引用，不带其他消息、附件或执行权限。演示不会发送给助手。</p>
              <button onClick={() => review.current?.close()}>取消</button>
              <button
                onClick={() => {
                  review.current?.close();
                  save('submit', text);
                }}
              >
                确认提交
              </button>
            </dialog>
          )}
          {error ? (
            <p role="alert">{error}</p>
          ) : (
            <small role="status">
              {pending ? '保存中…' : chat.draft || chat.draftQuotes?.length ? '草稿已保存' : ''}
            </small>
          )}
        </div>
      </div>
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
    const channel = new BroadcastChannel('awos.preview');
    let generation = 0;
    function refresh() {
      const request = ++generation;
      json<Conversation[]>(endpoint).then(
        (items) => {
          if (request !== generation) return;
          setChats((current) =>
            current
              ? current.flatMap((chat) => {
                  const next = items.find((item) => item.id === chat.id);
                  if (!next) return [];
                  if (next.revision < chat.revision) return [chat];
                  if (next.draft !== chat.draft) {
                    return [{ ...next, draft: chat.draft, revision: chat.revision }];
                  }
                  return [next];
                })
              : items,
          );
        },
        (reason) => setError(reason.message),
      );
    }
    refresh();
    channel.onmessage = refresh;
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      generation++;
      channel.close();
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);
  const latest = useRef(chats);
  useEffect(() => {
    latest.current = chats;
  }, [chats]);
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      const active =
        latest.current?.filter((chat) => chat.runState === 'busy' || chat.runState === 'approval') ?? [];
      await Promise.all(
        active.map(async ({ id, revision }) => {
          try {
            const params = new URLSearchParams({ id, revision: String(revision) });
            const next = await json<Conversation | null>(endpoint + '/progress?' + params, {
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
            });
            if (!next || controller.signal.aborted) return;
            setChats((items) =>
              items?.map((chat) =>
                chat.id === id && chat.revision === revision && next.draft === chat.draft ? next : chat,
              ),
            );
          } catch {
            // 短暂断线时保留当前输入，下一次再核对。
          }
        }),
      );
      if (!controller.signal.aborted) timer = setTimeout(refresh, 1500);
    }
    let timer = setTimeout(refresh, 1500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);
  const open = (key: string) => navigate('/?conversation=' + encodeURIComponent(key));
  const [saving, setSaving] = useState<string[]>([]);
  const [incoming, setIncoming] = useState<Transfer>();
  const tabs = useConversationTabs(id, chats, open);
  if (!chats) return error ? <p role="alert">{error}</p> : <p>正在读取对话…</p>;
  const current = chats.find((chat) => chat.id === id);
  const names = new Set([...projects, ...chats.map((chat) => chat.project)].filter(Boolean));

  return (
    <div className="conversation-workspace">
      <ConversationList
        onDelete={(key) => {
          setChats((items) =>
            items!
              .filter((item) => item.id !== key)
              .map((item) => {
                const next = structuredClone(item);
                return forgetSource(next, key) ? next : item;
              }),
          );
          storeLayout('previews.' + key, '');
          const channel = new BroadcastChannel('awos.preview');
          channel.postMessage(key);
          channel.close();
          tabs.remove(key);
        }}
        onChange={(saved, created) => {
          setChats((items) =>
            created
              ? [saved, ...items!]
              : items!.map((item) =>
                  item.id === saved.id
                    ? { ...item, parentId: saved.parentId, archived: saved.archived }
                    : item,
                ),
          );
          if (created) open(saved.id);
        }}
        chats={chats}
        id={id}
        open={open}
        beside={tabs.beside}
      />
      <div>
        {tabs.toolbar}
        {id === 'new' ? (
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              setBusy(true);
              setError('');
              try {
                const chat = await post<Conversation>(endpoint, {
                  action: 'create',
                  project: form.get('project'),
                  directory: form.get('directory'),
                });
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
            <label>
              演示目录（可选，仅用于提示，不授权访问）
              <input name="directory" maxLength={4096} placeholder="完整目录路径" />
            </label>
            <p>可先记下问题，无需选择目录。</p>
            <button className="nav-item" disabled={busy}>
              开始对话
            </button>
            {error && <p role="alert">{error}</p>}
          </form>
        ) : !current ? (
          <p role="alert">找不到这条对话，请从列表重新选择。</p>
        ) : null}
        <div
          className="chat-panes"
          onDragOver={(e) => {
            if (tabs.beside && e.dataTransfer.types.includes(dragType)) e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            tabs.beside?.(e.dataTransfer.getData(dragType));
          }}
          style={{
            gridTemplateColumns:
              tabs.active.length === 2 && !tabs.focus
                ? tabs.width + 'fr ' + (100 - tabs.width) + 'fr'
                : '1fr',
          }}
        >
          {[...new Set([...(current ? tabs.active : []), ...saving])].map((key) => {
            const chat = chats.find((item) => item.id === key);
            return chat ? (
              <ConversationPane
                incoming={incoming?.target === key ? incoming : undefined}
                consumed={() => setIncoming(undefined)}
                routing={{
                  chats,
                  beside: chats.find((c) => c.id !== key && tabs.active.includes(c.id)),
                  transfer: (value) => {
                    tabs.reveal(value.target);
                    setIncoming(value);
                  },
                }}
                hidden={!tabs.active.includes(key) || (!!tabs.focus && tabs.focus !== key)}
                retain={(pending) =>
                  setSaving((keys) =>
                    pending ? [...new Set([...keys, key])] : keys.filter((item) => item !== key),
                  )
                }
                controls={tabs.controls(key)}
                key={chat.id}
                chat={chat}
                created={(saved) => {
                  setChats((items) => [saved, ...items!]);
                  open(saved.id);
                }}
                update={(saved) =>
                  setChats((items) =>
                    items!.map((item) =>
                      item.id === saved.id
                        ? { ...saved, parentId: item.parentId, archived: item.archived }
                        : item,
                    ),
                  )
                }
              />
            ) : (
              <p key={key} role="alert">
                会话不可用，请重新核对。
              </p>
            );
          })}
        </div>
      </div>
    </div>
  );
}
