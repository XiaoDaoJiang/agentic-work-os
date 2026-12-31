import React, { useRef, useState } from 'react';
import type { Conversation, Turn, Preview } from '../../server/src/work-contract';
import { read, save } from './conversation-tabs';
import './conversation-previews.css';

function kind(item: Preview) {
  if (item.page) return '网页';
  if (item.mimeType.startsWith('video/')) return '视频';
  if (item.mimeType.startsWith('audio/')) return '音频';
  if (item.mimeType.startsWith('image/')) return '图片';
  return 'HTML';
}
function Content({ file }: { file: Preview }) {
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  React.useEffect(() => {
    if (!file.page) return;
    const abort = new AbortController();
    fetch(file.page, {
      mode: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]),
    })
      .then(async (response) => {
        if (!response.ok)
          setError(
            response.status === 403 || response.status === 401
              ? '权限受限'
              : response.status === 404
                ? '文件不可用'
                : '服务不可达',
          );
        else setHtml(await response.text());
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('服务不可达');
      });
    return () => abort.abort();
  }, [file.page]);
  if (error) return <p role="alert">{error}</p>;
  const src = 'data:' + file.mimeType + ';base64,' + file.base64;
  const onError = () => setError('文件不可用');
  if (kind(file) === '视频') return <video controls preload="none" src={src} onError={onError} />;
  if (kind(file) === '音频') return <audio controls preload="none" src={src} onError={onError} />;
  if (kind(file) === '图片') return <img alt={file.name} src={src} onError={onError} />;
  let content = html;
  if (!file.page) {
    try {
      content = new TextDecoder().decode(Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0)));
    } catch {
      return <p role="alert">文件不可用</p>;
    }
  }
  if (!content) return <p>正在读取网页…</p>;
  return (
    <iframe
      sandbox=""
      title={file.name}
      srcDoc={
        `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">` +
        content
      }
    />
  );
}
export function PreviewSources({ turn }: { turn: Turn }) {
  if (!turn.previews?.length) return null;
  return (
    <details>
      <summary>本轮成果</summary>
      {turn.previews.map((item) => (
        <mark key={item.id} id={'source-' + item.id} tabIndex={-1}>
          {item.name}
        </mark>
      ))}
    </details>
  );
}
type View = { seen: string[]; pinned: string[]; tabs: string[]; current: string };
function restore(key: string): View {
  const fields = read(key).split('|');
  const ids = (index: number) => fields[index]?.split(',').filter(Boolean) ?? [];
  return { seen: ids(0), pinned: ids(1), tabs: ids(2), current: fields[3] ?? '' };
}
export function Previews({ chat }: { chat: Conversation }) {
  const key = 'previews.' + chat.id;
  const [view, setView] = useState(() => restore(key));
  const [large, expand] = useState(false);
  const [list, setList] = useState(false);
  const entry = useRef<HTMLButtonElement>(null);
  const items = chat.turns
    .flatMap((turn, i) => turn.previews?.map((file) => ({ ...file, round: i + 1 })) ?? [])
    .reverse();
  const ids = items.map((item) => item.id);
  const previous = useRef(ids);
  const badge = useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    if (
      ids.some((id) => !previous.current.includes(id)) &&
      matchMedia('(prefers-reduced-motion: no-preference)').matches
    )
      badge.current?.animate(
        [{ transform: 'translateY(0)' }, { transform: 'translateY(-2px)' }, { transform: 'translateY(0)' }],
        320,
      );
    previous.current = ids;
  });
  if (!items.length) return null;
  const unread = items.filter((item) => !view.seen.includes(item.id)).length;
  const active = items.find((item) => item.id === view.current);
  const pinned = view.pinned.includes(view.current);
  function change(patch: Partial<View>) {
    const next = { ...view, ...patch };
    setView(next);
    save(key, [next.seen, next.pinned, next.tabs, next.current].join('|'));
  }
  function select(id: string) {
    change({ current: id, tabs: [...new Set([...view.tabs, id])], seen: [...new Set([...view.seen, id])] });
    setList(false);
    entry.current?.focus();
  }
  function locate() {
    const mark = document.getElementById('source-' + view.current);
    const group = mark?.closest('details');
    if (group) group.open = true;
    expand(false);
    requestAnimationFrame(() => mark?.focus());
  }
  return (
    <aside
      className="chat-preview"
      aria-label="成果预览"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setList(false);
          entry.current?.focus();
        }
      }}
    >
      <div>
        {active && (
          <button
            aria-pressed={pinned}
            onClick={() =>
              change({
                pinned: pinned
                  ? view.pinned.filter((id) => id !== view.current)
                  : [...view.pinned, view.current],
              })
            }
          >
            {pinned ? '取消固定' : '固定当前预览'}
          </button>
        )}
        <button
          aria-expanded={list}
          ref={entry}
          aria-description={'最新成果 ' + items[0]!.name}
          title={items[0]!.name}
          onClick={() => setList(!list)}
        >
          预览 ·{' '}
          <span ref={badge} aria-live="polite">
            {unread} 新增
          </span>{' '}
          ⌄
        </button>
        {list && (
          <div className="preview-list">
            {items.map((item) => (
              <button key={item.id} onClick={() => select(item.id)}>
                {item.name} · {kind(item)} · 第 {item.round} 轮
              </button>
            ))}
          </div>
        )}
      </div>
      {active && (
        <>
          {[...new Set([...view.pinned, ...view.tabs])]
            .map((id) => items.find((item) => item.id === id))
            .map(
              (item) =>
                item && (
                  <button key={item.id} aria-pressed={item === active} onClick={() => select(item.id)}>
                    {view.pinned.includes(item.id) ? '📌 ' : ''}
                    {item.name}
                  </button>
                ),
            )}
          <button className="tool-focus" aria-pressed={large} onClick={() => expand(!large)}>
            {large ? '恢复分栏' : '聚焦预览'}
          </button>
          <Content key={active.id} file={active} />
          <button onClick={locate}>回到第 {active.round} 轮</button>
          <button
            onClick={() => {
              expand(false);
              const tabs = view.tabs.filter((id) => id !== active.id);
              change({
                tabs,
                current: tabs.at(-1) ?? '',
                pinned: view.pinned.filter((id) => id !== active.id),
              });
            }}
          >
            关闭预览
          </button>
        </>
      )}
    </aside>
  );
}
