import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import type {
  WorkAction,
  WorkAttempt,
  WorkDetail,
  WorkInput,
  WorkList,
  WorkMode,
  WorkResult,
  WorkState,
} from '../../server/src/work-contract';
import { ResultComparison, ResultContent } from './studio-content';
import type { DownloadChoice } from './studio-content';
import { readRoute, returnToWork, workHref } from './work-location';

const paths = {
  compose: 'M5 12h14 M12 5v14',
  work: 'M4 7h16v13H4z M4 7V4h16v3 M9 12h6 M9 16h6',
  archive: 'M4 4h16v5H4z M6 9v10h12V9 M10 13h4',
  terminal: 'm6 8 4 4-4 4 M13 16h5 M4 5h16v14H4z',
  arrow: 'M4 12h15 m-6-6 6 6-6 6',
  corner: 'M6 18 18 6 M8 6h10v10',
  chevron: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  pen: 'm4 16 11-11 4 4L8 20H4z M13 7l4 4',
  route: 'M6 18h10a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h6 M5 18h.01 M19 6h.01',
  image: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15 9h.01',
  code: 'm8 6-6 6 6 6 m8-12 6 6-6 6 M14 4l-4 16',
  search: 'M15.8 15.8 20 20 M17 11a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  calendar: 'M4 6h16v14H4z M8 3v6 M16 3v6 M4 11h16 M8 15h3',
  spark: 'M12 2v20 M2 12h20 M5 5l14 14 M19 5 5 19',
  layers: 'm12 4 9 5-9 5-9-5 9-5Z M3 13l9 5 9-5 M3 17l9 5 9-5',
  download: 'M12 3v12 M8 11l4 4 4-4 M4 17v4h16v-4',
  check: 'm5 12 4 4L19 6',
  info: 'M12 10v6 M12 7h.01 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z',
  stop: 'M6 6h12v12H6z',
  file: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 13h6 M9 17h6',
} as const;
type IconName = keyof typeof paths;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="symbol"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

const categoryIcons: Record<string, IconName> = {
  写作: 'pen',
  旅行: 'route',
  艺术: 'image',
  编程: 'code',
  研究: 'search',
  日常: 'calendar',
  创意: 'spark',
  综合: 'layers',
};

const labels: Record<WorkState, string> = {
  running: '进行中',
  ready: '等你验收',
  accepted: '已验收',
  rejected: '已退回',
  failed: '执行失败',
  cancelled: '已停止',
  interrupted: '已中断',
};
const dateTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function stateLabel(state: WorkState, mode: WorkMode) {
  if (mode === 'demo' && state === 'ready') return '等你确认';
  if (mode === 'demo' && state === 'accepted') return '演示已确认';
  return labels[state];
}

function submitShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
}

export function workTitle(title: string) {
  const characters = Array.from(title);
  if (characters.length <= 32) return title;
  const first = title.split(/[。！？!?]/, 1)[0]?.trim();
  return first && first.length >= 5 && first.length <= 32 ? first : characters.slice(0, 32).join('') + '…';
}

function dateLabel(date: string) {
  const value = new Date(date);
  return Number.isNaN(value.getTime()) ? '' : dateTime.format(value);
}

function status(state: WorkState, mode: WorkMode) {
  return (
    <span className={`work-state state-${state}`}>
      <i />
      {stateLabel(state, mode)}
    </span>
  );
}

type Navigate = (href: string) => void;

function Link({
  href,
  navigate,
  children,
  className,
  label,
  selected,
}: {
  href: string;
  navigate: Navigate;
  children: ReactNode;
  className?: string;
  label?: string;
  selected?: boolean;
}) {
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(href);
  }
  return (
    <a
      href={href}
      onClick={follow}
      className={className}
      aria-label={label}
      aria-current={selected ? 'page' : undefined}
    >
      {children}
    </a>
  );
}

function FindWork({ list, navigate }: { list?: WorkList; navigate: Navigate }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  function open() {
    setQuery('');
    dialog.current?.showModal();
  }
  useEffect(() => {
    function shortcut(event: globalThis.KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented || event.altKey || event.shiftKey) return;
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      if (!dialog.current?.open) open();
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const words = query?.trim().toLowerCase().split(/\s+/);
  const matches = words
    ? list?.works.filter((work) => {
        const text = [
          work.title,
          stateLabel(work.state, work.mode),
          work.mode === 'demo' ? '演示' : '本机 Codex',
          work.archivedAt ? '已归档' : '',
        ]
          .join(' ')
          .toLowerCase();
        return words.every((word) => text.includes(word));
      })
    : undefined;
  function select(href: string) {
    dialog.current?.close();
    navigate(href);
  }
  function resultLabel() {
    if (!matches) return '正在读取…';
    if (!matches.length) return query?.trim() ? '没有匹配的工作' : '还没有工作记录';
    return query?.trim() ? `找到 ${matches.length} 项工作` : '最近的工作 · 包括已归档';
  }
  function keyboard(e: KeyboardEvent<HTMLDialogElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.currentTarget.close();
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('input, a'));
    const at = items.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    items[at + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  }
  return (
    <>
      <button
        type="button"
        className="nav-item find-trigger"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        onClick={open}
      >
        <Icon name="search" />
        <span>查找工作</span>
        <span>工作记录</span>
        <kbd aria-hidden="true">{navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
      </button>
      <dialog
        ref={dialog}
        className="work-finder"
        aria-label="查找工作"
        onKeyDown={keyboard}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        onClose={(e) => {
          if (!e.currentTarget.open) setQuery(null);
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (matches?.[0]) select(workHref(matches[0].id));
          }}
        >
          <Icon name="search" />
          <input
            type="search"
            aria-label="按标题或状态查找"
            placeholder="查找标题或状态"
            value={query ?? ''}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className="button button-quiet"
            aria-label="关闭查找"
            onClick={() => dialog.current?.close()}
          >
            关闭
          </button>
        </form>
        <p role="status">{resultLabel()}</p>
        <div className="find-results">
          {matches?.map((work) => (
            <Link key={work.id} href={workHref(work.id)} navigate={select}>
              <Icon name={work.archivedAt ? 'archive' : 'work'} />
              <span>
                <strong>{work.title}</strong>
                <small>
                  {work.archivedAt ? '已归档 · ' : ''}
                  {work.mode === 'demo' ? '演示' : '本机 Codex'} · {dateLabel(work.updatedAt)}
                </small>
              </span>
              {status(work.state, work.mode)}
            </Link>
          ))}
        </div>
      </dialog>
    </>
  );
}

export function Sidebar({
  list,
  route,
  navigate,
}: {
  list?: WorkList;
  route: ReturnType<typeof readRoute>;
  navigate: Navigate;
}) {
  const works = list?.works.filter((work) => !work.archivedAt) ?? [];
  const newWork = !route.workId && !route.archive;
  const source = returnToWork(route);
  return (
    <aside className="studio-rail" aria-label="工作导航">
      <div className="rail-head">
        <Link href="/" navigate={navigate} className="brand" label="Agentic Work OS 首页">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span>
            本地工作台<small>Agentic Work OS</small>
          </span>
        </Link>
        <nav className="rail-nav" aria-label="工作分类">
          <Link href="/" navigate={navigate} className="nav-item new-work" selected={newWork}>
            <Icon name="compose" />
            新工作
          </Link>
          <Link
            href="/?archive=1"
            navigate={navigate}
            className="nav-item archive-link"
            selected={route.archive}
          >
            <Icon name="archive" />
            已归档
          </Link>
          <FindWork list={list} navigate={navigate} />
        </nav>
      </div>
      <nav className="rail-records" aria-label="工作记录">
        <h2>工作记录</h2>
        {works.length === 0 && <p>{list ? '发起的工作会出现在这里。' : '正在读取…'}</p>}
        {works.map((work) => (
          <Link
            key={work.id}
            href={workHref(work.id)}
            navigate={navigate}
            selected={route.workId === work.id}
            className="record-item"
          >
            <span title={work.title}>{workTitle(work.title)}</span>
            <span className="record-meta">
              {work.mode === 'codex' ? '本机 Codex' : work.state !== 'accepted' && '演示'}
              {status(work.state, work.mode)}
            </span>
          </Link>
        ))}
      </nav>
      <a href={source ? '/?view=code&' + source.href.slice(2) : '/?view=code'} className="rail-foot">
        <Icon name="terminal" />
        <span>代码工作台</span>
        <Icon name="corner" />
      </a>
    </aside>
  );
}

export function Archive({ list, navigate }: { list?: WorkList; navigate: Navigate }) {
  const works = list?.works.filter((work) => work.archivedAt) ?? [];
  return (
    <section className="archive-page">
      <div className="page-heading">
        <h1>已归档</h1>
        <p>这里可以找回归档的工作和每次成果。</p>
      </div>
      {works.length ? (
        <ul className="archive-list">
          {works.map((work) => (
            <li key={work.id}>
              <Link href={workHref(work.id)} navigate={navigate}>
                <span className="row-icon">
                  <Icon name="archive" />
                </span>
                <span className="archive-name">
                  <strong title={work.title}>{workTitle(work.title)}</strong>
                  <small>
                    {work.mode === 'demo' ? '演示' : '本机 Codex'} ·{' '}
                    {work.archivedAt && dateLabel(work.archivedAt)} 归档
                  </small>
                </span>
                {status(work.state, work.mode)}
                <Icon name="chevron" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty-state">
          <Icon name="archive" />
          <strong>{list ? '这里还没有归档的工作' : '正在读取归档…'}</strong>
          {list && (
            <Link className="plain-link" href="/" navigate={navigate}>
              开始一项工作 <Icon name="arrow" />
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

export type Draft = Pick<WorkInput, 'instruction' | 'exampleId'> & { previous?: string };

export function Composer({
  list,
  available,
  sessionReady,
  unavailable,
  pending,
  navigate,
  onStart,
  draft,
  onDraft,
}: {
  list?: WorkList;
  available: boolean;
  sessionReady: boolean;
  unavailable: boolean;
  pending?: string;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  navigate: Navigate;
  onStart: (input: Omit<WorkInput, 'requestId'>) => void;
}) {
  const { instruction, exampleId, previous } = draft;
  const [mode, setMode] = useState<WorkMode>('demo');
  const input = useRef<HTMLTextAreaElement>(null);
  const locked = !list || unavailable || list.busy || !!pending;
  const valid = !locked && Boolean(instruction.trim()) && (mode === 'demo' || available);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid) return;
    onStart({
      instruction: instruction.trim(),
      mode,
      ...(mode === 'demo' && exampleId ? { exampleId } : {}),
    });
  }
  return (
    <section className="composer-page">
      <div className="page-heading home-heading">
        <h1>你想完成什么？</h1>
        <p>写下目标，稍后从「工作记录」查看进展。</p>
      </div>
      {list?.busy && (
        <div className="notice busy-note" role="status">
          <Icon name="info" />
          <p>已有工作在进行或等待处理。</p>
          {list.activeWorkId ? (
            <Link href={workHref(list.activeWorkId)} navigate={navigate} className="plain-link">
              查看当前工作
            </Link>
          ) : (
            <a href="/?view=code" className="plain-link">
              打开代码工作台
            </a>
          )}
        </div>
      )}
      <form onSubmit={submit} className="compose-form">
        <label htmlFor="instruction" className="sr-only">
          你想完成什么？
        </label>
        <textarea
          id="instruction"
          ref={input}
          rows={4}
          maxLength={4000}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          aria-describedby="mode-note"
          placeholder="比如，帮我安排一个轻松的周末，列出路线、预算和雨天备选。"
          value={instruction}
          readOnly={!!pending}
          onChange={(event) => onDraft({ instruction: event.target.value })}
          onKeyDown={submitShortcut}
        />
        <div className="compose-actions">
          <div className="mode-select" role="group" aria-label="执行方式" aria-describedby="mode-note">
            <button
              type="button"
              aria-pressed={mode === 'demo'}
              disabled={!!pending}
              onClick={() => setMode('demo')}
            >
              演示
            </button>
            <button
              type="button"
              aria-pressed={mode === 'codex'}
              disabled={!available || !!pending}
              title={
                !sessionReady ? '正在检查本机能力' : available ? '使用本机登录的 Codex' : '本机尚未开启 Codex'
              }
              onClick={() => setMode('codex')}
            >
              本机 Codex
            </button>
          </div>
          <div className="compose-submit">
            {instruction.length > 0 && <span className="character-count">{instruction.length} / 4000</span>}
            <span className="shortcut-hint">
              <kbd>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'}</kbd>
              <kbd>↵</kbd>
            </span>
            <button type="submit" className="button button-primary" disabled={!valid}>
              {pending === 'create' ? '正在开始…' : mode === 'demo' ? '开始演示' : '开始工作'}
              <Icon name="arrow" />
            </button>
          </div>
        </div>
      </form>
      <p className="mode-note" id="mode-note" role="status">
        <Icon name="info" />
        {mode === 'codex' ? (
          'Codex 会在本机独立目录中工作并核对生成的文件。请只提交可信内容。'
        ) : !sessionReady ? (
          '正在检查本机能否使用 Codex…'
        ) : (
          <span>
            {instruction.trim() && !exampleId
              ? '演示会把你的要求整理成一张待填写的行动卡。'
              : '演示只展示预设内容。'}
            {available ? '要实际完成工作，请选择「本机 Codex」。' : '本机暂未启用 Codex。'}
          </span>
        )}
      </p>
      <section className="examples" aria-label="示例">
        <div className="section-heading">
          <h2>从示例开始</h2>
          {previous && exampleId ? (
            <button
              className="plain-link"
              disabled={!!pending}
              type="button"
              onClick={() => {
                onDraft({ instruction: previous });
                input.current?.focus();
              }}
            >
              恢复原文
            </button>
          ) : (
            <span>点击填入，可编辑</span>
          )}
        </div>
        <div className="example-grid">
          {list?.examples.map((item) => (
            <button
              type="button"
              key={item.id}
              className="example"
              disabled={!!pending}
              onClick={() => {
                onDraft({
                  instruction: item.instruction,
                  exampleId: item.id,
                  previous: exampleId ? previous : instruction,
                });
                input.current?.focus();
              }}
            >
              <span className={`example-icon category-${categoryIcons[item.category] ?? 'file'}`}>
                <Icon name={categoryIcons[item.category] ?? 'file'} />
              </span>
              <span className="example-text">
                <small>{item.category}</small>
                <strong>{item.title}</strong>
              </span>
              <Icon name="corner" />
            </button>
          ))}
        </div>
        {!list && <p className="loading-note">正在读取示例…</p>}
      </section>
    </section>
  );
}

type RunAction = (action: WorkAction, instruction?: string, choice?: DownloadChoice) => void;
const secondaryActions = {
  reject: '退回成果',
  cleanup: '清理本地副本',
  archive: '归档',
  restore: '移出归档',
} as const;

function PreviousResult({
  workId,
  previous,
  current,
  navigate,
}: {
  workId: string;
  previous: { attempt: WorkAttempt; version: number };
  current: { attempt: WorkAttempt; version: number; result: WorkResult };
  navigate: Navigate;
}) {
  const [response, setResponse] = useState<{ result: WorkResult | null } | { error: true }>();
  const [retry, setRetry] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const previousId = previous.attempt.id;
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    async function read() {
      try {
        const path = `/api/works/${encodeURIComponent(workId)}?runId=${encodeURIComponent(previousId)}`;
        const reply = await fetch(path, { cache: 'no-store', signal });
        if (!reply.ok) throw new Error('Previous result unavailable');
        const detail: WorkDetail = await reply.json();
        if (detail.work.id !== workId || detail.current.id !== previousId) {
          throw new Error('Unexpected work or version');
        }
        if (!controller.signal.aborted) setResponse({ result: detail.result });
      } catch {
        if (!controller.signal.aborted) setResponse({ error: true });
      }
    }
    void read();
    return () => controller.abort();
  }, [workId, previousId, retry]);

  return (
    <div ref={panel} className="comparison-panel" role="region" aria-label="成果对照" tabIndex={-1}>
      {!response ? (
        <p className="comparison-message" role="status">
          正在读取上一版成果…
        </p>
      ) : 'error' in response ? (
        <div className="comparison-message">
          <p role="status">暂时无法读取上一版成果。</p>
          <button
            type="button"
            className="plain-link"
            onClick={() => {
              panel.current?.focus({ preventScroll: true });
              setResponse(undefined);
              setRetry((count) => count + 1);
            }}
          >
            重新读取上一版
          </button>
        </div>
      ) : (
        <ResultComparison previous={{ ...previous, result: response.result }} current={current} />
      )}
      <Link href={workHref(workId, previousId)} navigate={navigate} className="plain-link comparison-open">
        打开上一版成果 <Icon name="arrow" />
      </Link>
    </div>
  );
}

export function WorkView({
  detail,
  navigate,
  pending,
  onAction,
  refreshError,
  revision: draft,
  onRevision,
}: {
  detail: WorkDetail;
  navigate: Navigate;
  pending?: string;
  onAction: RunAction;
  refreshError: boolean;
  revision?: string;
  onRevision?: (draft: string) => void;
}) {
  const { work, current, result, progress, history, notice, actions } = detail;
  const [editor, setEditor] = useState<'revise' | 'cleanup'>();
  const [localDraft, setLocalDraft] = useState('');
  const [compareOpen, setCompareOpen] = useState(false);
  const [openDownload, setOpenDownload] = useState(false);
  const reviseButton = useRef<HTMLButtonElement>(null);
  const downloadButton = useRef<HTMLButtonElement>(null);
  const latest = current.id === work.latestRunId;
  const demo = work.mode === 'demo';
  const busy = !!pending || refreshError;
  const can = (action: WorkAction) => actions.includes(action);
  const version = history.findIndex((attempt) => attempt.id === current.id) + 1;
  const canRevise = latest && can('revise');
  const editing = editor === 'revise' && canRevise;
  const revision = draft ?? localDraft;
  const previous =
    latest && result && version > 1
      ? history
          .slice(0, version - 1)
          .reverse()
          .find(({ state }) => state === 'ready' || state === 'accepted' || state === 'rejected')
      : undefined;

  function closeRevision() {
    setEditor(undefined);
    reviseButton.current?.focus();
  }

  function download(choice: DownloadChoice) {
    if (openDownload) downloadButton.current?.focus();
    setOpenDownload(false);
    onAction('download', undefined, choice);
  }

  return (
    <section className="work-page">
      <div className="work-heading">
        <div className="work-meta" role="status">
          <span className="mode-flag">{demo ? '演示' : '本机 Codex'}</span>
          {status(current.state, work.mode)}
          {work.archivedAt && (
            <span className="archived-label">
              <Icon name="archive" />
              已归档
            </span>
          )}
        </div>
        <h1>{workTitle(work.title)}</h1>
        <p>
          第 {version} 次 · {dateLabel(current.createdAt)}
          {!latest && (
            <Link className="plain-link latest-link" href={workHref(work.id)} navigate={navigate}>
              查看最新版本
              <Icon name="arrow" />
            </Link>
          )}
        </p>
      </div>
      {notice && (
        <div className="notice work-notice" role="status">
          <Icon name="info" />
          <p>{notice}</p>
        </div>
      )}
      <div className="work-layout">
        <div className="work-center">
          <details className="request-panel">
            <summary>
              <Icon name="work" />
              {version === 1 ? '工作要求' : '最初的要求'}
              <Icon name="down" />
            </summary>
            <p>{history[0]?.instruction ?? current.instruction}</p>
          </details>
          {version > 1 && (
            <p className="revision-caption">
              <strong>本次要求</strong>
              <span>{current.instruction}</span>
            </p>
          )}
          <section className="result-panel" aria-labelledby="result-heading">
            <header className="panel-heading">
              <h2 id="result-heading">成果</h2>
              {result?.summary && can('download') && (
                <button
                  type="button"
                  className="button button-quiet copy-text"
                  disabled={busy}
                  onClick={() => download({ kind: 'copy' })}
                >
                  {result.outputs.length ? '复制总结' : '复制正文'}
                </button>
              )}
              {result && can('download') && (
                <div
                  className="download-wrap"
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setOpenDownload(false);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      setOpenDownload(false);
                      downloadButton.current?.focus();
                    }
                  }}
                >
                  <button
                    ref={downloadButton}
                    type="button"
                    className="button button-quiet"
                    disabled={busy}
                    aria-expanded={openDownload}
                    onClick={() => setOpenDownload((value) => !value)}
                  >
                    <Icon name="download" />
                    {pending === 'download' ? '正在准备…' : '下载'}
                  </button>
                  {openDownload && (
                    <div className="download-options" role="group" aria-label="下载内容">
                      {result.outputs.map((file) => (
                        <button
                          type="button"
                          key={file.name}
                          onClick={() => download({ kind: 'file', name: file.name })}
                        >
                          {file.name}
                        </button>
                      ))}
                      {result.summary.trim() && (
                        <button type="button" onClick={() => download({ kind: 'summary' })}>
                          文字总结（.md）
                        </button>
                      )}
                      <button type="button" onClick={() => download({ kind: 'all' })}>
                        完整结果（JSON）
                      </button>
                    </div>
                  )}
                </div>
              )}
            </header>
            {previous && result && (
              <details
                className="result-comparison"
                onToggle={(event) => setCompareOpen(event.currentTarget.open)}
              >
                <summary>
                  与上一版成果对照 <Icon name="down" />
                </summary>
                {compareOpen && (
                  <PreviousResult
                    key={previous.id}
                    workId={work.id}
                    previous={{ attempt: previous, version: history.indexOf(previous) + 1 }}
                    current={{ attempt: current, version, result }}
                    navigate={navigate}
                  />
                )}
              </details>
            )}
            {result ? (
              <ResultContent result={result} preferSummary={demo && version > 1} />
            ) : (
              <div className="empty-state result-empty">
                <Icon name={current.state === 'running' ? 'layers' : 'file'} />
                <strong>{current.state === 'running' ? '正在准备成果' : '这次没有可读成果'}</strong>
                {current.state === 'running' && <p>稍后可从「工作记录」回来查看。</p>}
                {canRevise && <p>选择「继续修改」，补充要求后再试。</p>}
              </div>
            )}
          </section>
          {actions.some((action) => action !== 'download') && (
            <div className={editing || editor === 'cleanup' ? 'work-actions' : 'work-actions docked'}>
              {can('cancel') && (
                <button
                  type="button"
                  className="button button-quiet"
                  disabled={busy}
                  onClick={() => onAction('cancel')}
                >
                  <Icon name="stop" />
                  停止工作
                </button>
              )}
              {(['archive', 'restore', 'reject', 'cleanup'] as const).filter(can).map((action) => (
                <button
                  type="button"
                  className="button button-quiet"
                  key={action}
                  disabled={busy || editing}
                  onClick={() => (action === 'cleanup' ? setEditor('cleanup') : onAction(action))}
                >
                  {secondaryActions[action]}
                </button>
              ))}
              <div className="primary-actions">
                {canRevise && (
                  <button
                    ref={reviseButton}
                    type="button"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() => setEditor(editing ? undefined : 'revise')}
                    aria-expanded={editing}
                  >
                    <Icon name="pen" />
                    继续修改
                  </button>
                )}
                {latest && can('accept') && (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busy || editing}
                    onClick={() => onAction('accept')}
                  >
                    <Icon name="check" />
                    {demo ? '确认演示' : '验收成果'}
                  </button>
                )}
              </div>
            </div>
          )}
          {editing && (
            <form
              className="action-panel"
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy && revision.trim()) onAction('revise', revision.trim());
              }}
            >
              <label htmlFor="revision">这次想改什么？</label>
              <p id="revision-note">
                {demo
                  ? '可以试试「精简一点」「提炼要点」或「改成表格」。'
                  : current.state === 'ready'
                    ? '本次成果会标为退回。Codex 将按你的要求做出新版本，原版仍可查看。'
                    : 'Codex 会开始新的一次处理，之前的成果仍可查看。'}
              </p>
              <textarea
                id="revision"
                rows={3}
                maxLength={4000}
                autoFocus
                readOnly={!!pending}
                aria-describedby="revision-note"
                aria-keyshortcuts="Control+Enter Meta+Enter Escape"
                placeholder="写下要调整或补充的地方…"
                value={revision}
                onChange={(event) => (onRevision ?? setLocalDraft)(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !pending && !event.nativeEvent.isComposing) closeRevision();
                  else submitShortcut(event);
                }}
              />
              <div>
                <button type="button" className="button button-quiet" disabled={busy} onClick={closeRevision}>
                  收起
                </button>
                <button type="submit" className="button button-primary" disabled={busy || !revision.trim()}>
                  {demo ? '开始修改（演示）' : '开始修改'}
                </button>
              </div>
            </form>
          )}
          {editor === 'cleanup' && can('cleanup') && (
            <div className="action-panel">
              <h3>清理本地副本？</h3>
              <p>清理会移走这次工作的本地副本。工作记录和验收成果仍可在此查看。</p>
              <div>
                <button
                  type="button"
                  className="button button-quiet"
                  disabled={busy}
                  onClick={() => setEditor(undefined)}
                >
                  返回
                </button>
                <button
                  type="button"
                  className="button button-primary"
                  disabled={busy}
                  onClick={() => onAction('cleanup')}
                >
                  确认清理
                </button>
              </div>
            </div>
          )}
          {pending && (
            <p className="pending-label" role="status">
              正在处理…
            </p>
          )}
        </div>
        <aside className="work-side" aria-label="进展和历史">
          <section className="timeline">
            <h2>工作进展</h2>
            {progress.length ? (
              <ol>
                {progress.map((step, index) => (
                  <li key={index} className={`step step-${step.status}`}>
                    <span
                      className="step-symbol"
                      role="img"
                      aria-label={
                        step.status === 'active' ? '进行中' : step.status === 'error' ? '异常' : '已完成'
                      }
                    >
                      {step.status === 'complete' ? (
                        <Icon name="check" />
                      ) : step.status === 'error' ? (
                        '!'
                      ) : (
                        <i />
                      )}
                    </span>
                    <span>{step.label}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p>尚无进度记录。</p>
            )}
          </section>
          <section className="version-history">
            <h2>历史版本</h2>
            <ol>
              {[...history].reverse().map((attempt, index) => (
                <li key={attempt.id}>
                  <Link
                    href={workHref(work.id, index === 0 ? undefined : attempt.id)}
                    navigate={navigate}
                    selected={attempt.id === current.id}
                    className="version-item"
                  >
                    <span className="version-info">
                      <strong>第 {history.length - index} 次</strong>
                      <small>{dateLabel(attempt.createdAt)}</small>
                    </span>
                    {status(attempt.state, work.mode)}
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </section>
  );
}
