import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import type {
  TextSource,
  TextVersion,
  WorkAction,
  WorkAttempt,
  WorkChange,
  WorkDetail,
  WorkInput,
  WorkList,
  WorkMode,
  WorkResult,
  WorkSearchHits,
  WorkState,
} from '../../server/src/work-contract';
import { ApiError, parseTaskInput, type TaskInput } from '../../server/src/contracts';
import { FolderButton, WorkspaceSelect } from './studio-folder';
import { Appearance, Brand } from './appearance';
import { HandoffPanel, type HandoffLoader } from './studio-handoff';
import { InteractionPanel, TryQuestions, type Respond } from './studio-interactions';
import { exampleEdit, summaryTitle } from '../../server/src/work-contract';
import { useMaterials, type MaterialDraft } from './studio-materials';
import {
  Practices,
  PracticeFeedback,
  practiceConflict,
  usePractices,
  type PracticeTools,
} from './studio-practices';
import { ResultComparison, ResultContent } from './studio-content';
import type { DownloadChoice, ResultReference } from './studio-content';
import { readRoute, projectHref, workHref } from './work-location';
import {
  ancestors,
  arrange,
  groups,
  modeLabel,
  pathOf,
  type Organizing,
  type Group,
  type RecordSummary,
} from './studio-grouping';
import type { useOrganization } from './studio-organization';

const paths = {
  compose: 'M5 12h14 M12 5v14',
  work: 'M4 7h16v13H4z M4 7V4h16v3 M9 12h6 M9 16h6',
  archive: 'M4 4h16v5H4z M6 9v10h12V9 M10 13h4',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18',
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
  ready: '未验收',
  accepted: '已验收',
  rejected: '已退回',
  retained: '已保留',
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
  if (mode === 'demo' && state === 'ready') return '未确认';
  if (mode === 'demo' && state === 'accepted') return '演示已确认';
  return labels[state];
}

function decisionPrompt(mode: WorkMode) {
  return mode === 'demo' ? '等你确认' : '等你验收';
}

function submitShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
}

const graphemes = new Intl.Segmenter();

export function workTitle(title: string) {
  if (title.length <= 32) return title;
  if (/\p{Nd}/u.test(title)) return summaryTitle(title);
  const first = title.split(/[。！？!?]/, 1)[0]?.trim();
  if (first && first.length >= 5 && first.length <= 32) return first;
  const characters = Array.from(graphemes.segment(title), (part) => part.segment);
  if (characters.length <= 32) return title;
  return characters.slice(0, 21).join('') + '…' + characters.slice(-10).join('');
}

function namedRecords<T extends RecordSummary>(works: T[]) {
  const counts = new Map<string, number>();
  const rows = works.map((work) => {
    let name = workTitle(work.title);
    if (name.length > 32) {
      const [price, next] = name.split(/[。！？!?…]/).filter((line) => /\p{Nd} ?[万亿]?元/u.test(line));
      if (price && !next) name = price.trim();
    }
    counts.set(name, (counts.get(name) ?? 0) + 1);
    return { work, name };
  });
  for (const row of rows) {
    if (counts.get(row.name) !== 1) row.name = row.work.title;
  }
  return rows;
}

function RecordName({ title, name }: { title: string; name: string }) {
  if (/\p{Nd}/u.test(name))
    return (
      <span className="record-number" title={title}>
        {name}
      </span>
    );
  const tail = name.length > 11 ? graphemes.segment(name).containing(name.length - 9).index : name.length;
  return (
    <span className="record-name" title={title}>
      <span>{name.slice(0, tail)}</span>
      {name.slice(tail)}
    </span>
  );
}

function Distinction({ work }: { work: RecordSummary }) {
  return work.distinction && <span className="record-distinction">{work.distinction}</span>;
}

function dateLabel(date: string) {
  const value = new Date(date);
  return Number.isNaN(value.getTime()) ? '' : dateTime.format(value);
}

function status(state: WorkState, mode: WorkMode, canAccept = false) {
  return (
    <span className={`work-state state-${state}`}>
      <i />
      {canAccept ? decisionPrompt(mode) : stateLabel(state, mode)}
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

const filters = ['全部', '进行中', '需处理', '已归档'] as const;
type WorkFilter = (typeof filters)[number];

function recordHref(work: RecordSummary) {
  return 'directory' in work ? projectHref(work.id, work.latestRunId) : workHref(work.id);
}

function recordLabel(work: RecordSummary) {
  if (work.state === 'draft') return '草稿';
  if (work.state === 'finished') return work.mode === 'demo' ? '演示结束' : '已结束';
  if (work.state === 'unverified') return '未检查';
  return stateLabel(work.state, work.mode ?? 'demo');
}

function workGroup(work: RecordSummary) {
  if (work.archivedAt) return '已归档';
  if (work.state === 'running') return '进行中';
  if (['ready', 'failed', 'interrupted', 'rejected'].includes(work.state)) return '需处理';
  return '其他';
}

function pendingLabel(work: RecordSummary) {
  const counts = work.pendingRequests;
  if (!counts) return '';
  return [counts.questions && '等我回答', counts.permissions && '等我授权'].filter(Boolean).join(' · ');
}

function recordStatus(work: RecordSummary) {
  const label = pendingLabel(work);
  return (
    <span className={`work-state state-${label ? 'ready' : work.state}`}>
      {!label && <i />}
      {label || recordLabel(work)}
    </span>
  );
}

function searchTerm(value: string) {
  return value.normalize().trim().toLowerCase();
}

function FindWork({
  works,
  current,
  navigate,
  index,
  titles,
}: {
  works?: RecordSummary[];
  current: string | null;
  navigate: Navigate;
  index: Organizing;
  titles: ReadonlyMap<string, string>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [filter, setFilter] = useState<WorkFilter>('全部');
  const [choice, setChoice] = useState<string>();
  const [lookup, setLookup] = useState<{ term: string; hits?: WorkSearchHits }>();
  function search(value: string, scope: WorkFilter) {
    setLookup((last) => (last?.term === searchTerm(value) ? last : undefined));
    setQuery(value);
    setFilter(scope);
    setChoice(undefined);
    input.current?.focus();
  }
  function open() {
    dialog.current?.showModal();
    search('', '全部');
  }
  useEffect(() => {
    function shortcut(event: globalThis.KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented || event.altKey || event.shiftKey) return;
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      if (dialog.current?.open) input.current?.focus();
      else open();
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const term = query === null ? undefined : searchTerm(query);
  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/work-goals?' + new URLSearchParams({ q: term, history: '1' }), {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
          cache: 'no-store',
        });
        if (!response.ok) throw new Error();
        const hits = await response.json();
        if (!controller.signal.aborted) setLookup({ term, hits });
      } catch {
        if (!controller.signal.aborted) setLookup({ term });
      }
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [term]);
  const hits = lookup?.term === term ? lookup?.hits : undefined;
  const words = term?.split(/\s+/);
  const needsAttention = (work: RecordSummary) => workGroup(work) === '需处理' || !!work.pendingRequests;
  const attention = works?.filter(needsAttention).length ?? 0;
  function searchRank(work: RecordSummary) {
    if (work.id === current) return 0;
    const group = workGroup(work);
    return group === '进行中' ? 1 : group === '需处理' ? 2 : 3;
  }
  const matches = words
    ? works
        ?.slice()
        .sort((a, b) => searchRank(a) - searchRank(b) || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
        .flatMap((work) => {
          if (filter !== '全部' && !(filter === '需处理' ? needsAttention(work) : workGroup(work) === filter))
            return [];
          if (!words[0]) return [{ work, href: recordHref(work), revision: undefined }];
          const org = index.get(work.id);
          const text = [
            work.title.normalize(),
            org?.project,
            ...(org?.tags ?? []),
            ...(org?.directories ?? []),
            pathOf(work.id, index, titles),
            work.distinction,
            'directory' in work ? work.directory : '',
            recordLabel(work),
            pendingLabel(work),
            work.state === 'ready' && work.mode ? decisionPrompt(work.mode) : '',
            modeLabel(work.mode, work.driverName),
            work.archivedAt ? '已归档' : '',
          ]
            .join(' ')
            .normalize()
            .toLowerCase();
          const missing = words.filter(
            (word) => !text.includes(word) && !hits?.goals[work.id]?.includes(word),
          );
          const revision = missing.length
            ? hits?.revisions[work.id]?.find((r) => missing.every((word) => r.words.includes(word)))
            : undefined;
          if (missing.length && !revision) return [];
          const href = revision ? workHref(work.id, revision.runId) : recordHref(work);
          return [{ work, href, revision }];
        })
    : undefined;
  const active = choice ? matches?.find((match) => match.work.id === choice) : matches?.[0];
  const activeId = active && 'result-' + active.work.id;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId, query, filter]);
  function select(href: string) {
    dialog.current?.close();
    navigate(href);
  }
  function resultLabel() {
    if (!matches) return '正在读取…';
    if (!works?.length) return '还没有工作记录';
    if (term && lookup?.term === term && !hits) return '暂时只能查找标题或状态';
    if (term && !hits && !matches.length) return '正在查找完整要求…';
    return matches.length ? `找到 ${matches.length} 项工作` : '没有匹配的工作';
  }
  function keyboard(e: KeyboardEvent<HTMLDialogElement>) {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.currentTarget.close();
    }
    if (e.target !== input.current || !matches?.length) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (active) select(active.href);
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const at = matches.findIndex((match) => match.work.id === choice);
    const next = e.key === 'ArrowDown' ? (at + 1) % matches.length : (at <= 0 ? matches.length : at) - 1;
    setChoice(matches[next]?.work.id);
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
      {attention > 0 && (
        <button
          type="button"
          className="nav-item attention-entry"
          aria-haspopup="dialog"
          onClick={() => {
            dialog.current?.showModal();
            search('', '需处理');
          }}
        >
          <Icon name="work" />
          <span>待我处理</span>
          <strong>{attention}</strong>
        </button>
      )}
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
        <div className="find-field">
          <Icon name="search" />
          <input
            ref={input}
            type="search"
            aria-label="按标题、要求或状态查找"
            aria-controls="work-matches"
            aria-activedescendant={activeId}
            placeholder="查找工作、修改要求、状态、项目、目录或标签"
            value={query ?? ''}
            onChange={(e) => search(e.target.value, filter)}
          />
          <button
            type="button"
            className="button button-quiet"
            aria-label="关闭查找"
            onClick={() => dialog.current?.close()}
          >
            关闭
          </button>
        </div>
        <div className="find-filters" role="group" aria-label="按状态筛选">
          {filters.map((scope) => (
            <button key={scope} aria-pressed={filter === scope} onClick={() => search(query ?? '', scope)}>
              {scope}
            </button>
          ))}
          <button
            aria-label="清除筛选"
            disabled={!query && filter === '全部'}
            onClick={() => search('', '全部')}
          >
            清除
          </button>
        </div>
        <p>
          <span role="status">{resultLabel()}</span>
          <span aria-hidden="true">↑ ↓ 选择　Enter 打开　Esc 关闭</span>
        </p>
        <div className="find-results" role="grid" aria-label="匹配的工作" id="work-matches">
          {matches?.map(({ work, href, revision }) => (
            <div key={work.id} role="row" id={'result-' + work.id} aria-selected={active?.work === work}>
              <div role="gridcell">
                <Link href={href} navigate={select} selected={work.id === current}>
                  <Icon name={work.archivedAt ? 'archive' : 'work'} />
                  <span className="find-name">
                    <strong>
                      {work.title}
                      <Distinction work={work} />
                    </strong>
                    <small>
                      {revision ? (
                        <b>第 {revision.version} 次的要求 · </b>
                      ) : (
                        work.id === current && <b>当前 · </b>
                      )}
                      {work.archivedAt ? '已归档 · ' : ''}
                      {modeLabel(work.mode, work.driverName) || '项目'} · {dateLabel(work.updatedAt)}
                      {index.get(work.id)?.project && ' · ' + index.get(work.id)?.project}
                      {index.get(work.id)?.parentId && ' · ' + pathOf(work.id, index, titles)}
                    </small>
                  </span>
                  {revision && revision.runId !== work.latestRunId ? (
                    <span className="work-state">历史版本</span>
                  ) : (
                    recordStatus(work)
                  )}
                </Link>
              </div>
            </div>
          ))}
        </div>
      </dialog>
    </>
  );
}

export const Sidebar = memo(function Sidebar({
  list,
  projects,
  openFolder,
  route,
  navigate,
  organization,
}: {
  list?: WorkList;
  route: ReturnType<typeof readRoute>;
  projects: RecordSummary[];
  openFolder?: (path: string) => void;
  navigate: Navigate;
  organization: ReturnType<typeof useOrganization>;
}) {
  const selectedId = route.selection.taskId || route.workId;
  const records = useRef<HTMLElement>(null);
  const entries = list || projects.length ? [...(list?.works ?? []), ...projects] : undefined;
  const works = (entries ?? [])
    .filter((work) => !work.archivedAt)
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.id.localeCompare(b.id));
  const [choice, setGroup] = useState<Group>();
  const [closedFolders, setClosedFolders] = useState(new Set<string>());
  function toggleFolder(label: string) {
    const next = new Set(closedFolders);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    setClosedFolders(next);
  }
  const hasTree = works.some((w) => organization.index.get(w.id)?.parentId);
  const hasFolders = works.some((w) => 'directory' in w || organization.index.get(w.id)?.directories.length);
  const group = choice ?? (!hasTree && hasFolders ? '按目录' : '工作树');
  const [folds, setFolds] = useState({ at: selectedId, ids: new Set<string>() });
  const { index } = organization;
  const collapsed = new Set(folds.ids);
  if (selectedId && folds.at !== selectedId) {
    for (const id of ancestors(selectedId, index)) collapsed.delete(id);
  }
  const titles = new Map((entries ?? []).map((w) => [w.id, workTitle(w.title)]));
  const names = new Map(namedRecords(works).map(({ work, name }) => [work.id, name]));
  const buckets = arrange(works, index, group, collapsed, (w) => recordLabel(w));
  useEffect(() => {
    records.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [selectedId, index, group, folds]);
  const newWork = !selectedId && !route.archive && !route.conversation;
  return (
    <aside className="studio-rail" aria-label="工作导航">
      <div className="rail-head">
        <Link href="/" navigate={navigate} className="brand" label="Agentic Work OS 首页">
          <Brand />
        </Link>
        <nav className="rail-nav" aria-label="工作分类">
          <Link
            href="/?conversation=new"
            navigate={navigate}
            className="nav-item"
            selected={!!route.conversation}
          >
            <Icon name="compose" />
            新对话
          </Link>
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
          <FindWork works={entries} current={selectedId} navigate={navigate} index={index} titles={titles} />
        </nav>
      </div>
      <nav ref={records} className="rail-records" aria-label="工作记录">
        <h2 className="sr-only">工作记录</h2>
        {!!works.length && (
          <div className="org-rail-head">
            <span>{works.length} 项</span>
            <select
              aria-label="查看方式"
              value={group}
              onChange={(event) => setGroup(event.target.value as Group)}
            >
              {groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </div>
        )}
        {organization.error && (
          <button className="plain-link" onClick={organization.refresh}>
            重试读取分组
          </button>
        )}
        {works.length === 0 && <p>{list ? '发起的工作会出现在这里。' : '正在读取…'}</p>}
        {buckets.map(({ label, items }) => (
          <div key={label}>
            {label &&
              (group === '按目录' && label !== '未关联目录' ? (
                <div className="directory-group">
                  <button
                    type="button"
                    className="directory-toggle"
                    aria-expanded={!closedFolders.has(label)}
                    title={label}
                    onClick={() => toggleFolder(label)}
                  >
                    <Icon name={closedFolders.has(label) ? 'chevron' : 'down'} />
                    <Icon name="folder" />
                    <span>{label}</span>
                  </button>
                  {openFolder && (
                    <button
                      type="button"
                      className="plain-link"
                      aria-label={'使用目录 ' + label + ' 新建工作'}
                      title="带入新工作"
                      onClick={() => openFolder(label)}
                    >
                      <Icon name="compose" />
                    </button>
                  )}
                </div>
              ) : (
                <h3 className="org-bucket">{label}</h3>
              ))}
            {!(group === '按目录' && closedFolders.has(label)) &&
              items.map(({ work, depth, branch }) => (
                <div key={work.id} className="org-trunk" style={{ paddingLeft: Math.min(64, depth * 12) }}>
                  {branch && (
                    <button
                      className="toggle"
                      aria-label={(collapsed.has(work.id) ? '展开' : '折叠') + titles.get(work.id)}
                      aria-expanded={!collapsed.has(work.id)}
                      onClick={() => {
                        const next = new Set(collapsed);
                        if (next.has(work.id)) next.delete(work.id);
                        else next.add(work.id);
                        setFolds({ at: selectedId, ids: next });
                      }}
                    >
                      {collapsed.has(work.id) ? '▸' : '▾'}
                    </button>
                  )}
                  <Link
                    href={recordHref(work)}
                    navigate={navigate}
                    selected={selectedId === work.id}
                    label={'directory' in work ? '查看工作 ' + work.title : undefined}
                    className="record-item"
                  >
                    <RecordName title={work.title} name={names.get(work.id) ?? work.title} />
                    {!('directory' in work) && <Distinction work={work} />}
                    <span className="record-meta">
                      {'directory' in work && group !== '按目录' && (
                        <span className="directory-name" title={work.directory}>
                          {work.distinction}
                        </span>
                      )}
                      {'directory' in work && work.location && (
                        <span>{work.location === 'local' ? 'Local' : 'Worktree'}</span>
                      )}
                      {work.mode === 'codex'
                        ? modeLabel(work.mode, work.driverName)
                        : work.mode && work.state !== 'accepted' && work.state !== 'finished' && '演示'}
                      {recordStatus(work)}
                    </span>
                  </Link>
                </div>
              ))}
          </div>
        ))}
      </nav>
      <div className="rail-tools">
        <Appearance />
      </div>
    </aside>
  );
});

export function Archive({ list, navigate }: { list?: WorkList; navigate: Navigate }) {
  const works = list?.works.filter((work) => work.archivedAt) ?? [];
  return (
    <section className="archive-page">
      <div className="page-heading">
        <h1>已归档</h1>
        <p>归档只把工作移出日常列表，保留每一版成果和原有决定。</p>
      </div>
      {works.length ? (
        <ul className="archive-list">
          {namedRecords(works).map(({ work, name }) => (
            <li key={work.id}>
              <Link href={workHref(work.id)} navigate={navigate}>
                <span className="row-icon">
                  <Icon name="archive" />
                </span>
                <span className="archive-name">
                  <strong title={work.title}>
                    {name}
                    <Distinction work={work} />
                  </strong>
                  <small>
                    {modeLabel(work.mode, work.driverName)} · {work.archivedAt && dateLabel(work.archivedAt)}{' '}
                    归档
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

type ProjectDraft = { location: NonNullable<TaskInput['workspace_mode']>; requestId?: string };
export type Draft = Pick<WorkInput, 'instruction' | 'exampleId' | 'directories' | 'textSource'> & {
  joinProject?: true;
  previous?: string;
  editedId?: string;
  project?: ProjectDraft;
};

export function sampleFor(draft: Draft, list?: WorkList) {
  const editedSample = list?.examples.find((item) => item.id === draft.editedId);
  const edit = editedSample && exampleEdit(editedSample, draft.instruction);
  return { editedSample, edit, selectedExample: edit ? editedSample?.id : draft.exampleId };
}

type OpenSource = (source: TextVersion, newTab: boolean, signal: AbortSignal) => Promise<void>;

function TextOrigin({
  source,
  list,
  openSource,
}: {
  source?: TextVersion | null;
  list?: WorkList;
  openSource: OpenSource;
}) {
  const [opening, setOpening] = useState<AbortController>();
  useLayoutEffect(() => () => opening?.abort(), [opening, source?.attemptId]);
  const work = source && list?.works.find((item) => item.id === source.workId);
  if (!source || !work) return <span role="status">暂时无法查看原稿</span>;
  function follow(event: MouseEvent<HTMLButtonElement>) {
    if (opening || !source || event.button > 1) return;
    const newTab = event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey;
    const controller = new AbortController();
    setOpening(controller);
    void openSource(source, newTab, controller.signal).finally(() => setOpening(undefined));
  }
  return (
    <div className="text-origin">
      <div>
        <small>
          第 {source.version} 次成果{source.project && ' · ' + source.project}
        </small>
        <strong>
          {work.title}
          {work.distinction && ' · ' + work.distinction}
        </strong>
      </div>
      <button
        type="button"
        role="link"
        className="plain-link"
        onMouseDown={(event) => {
          if (event.button === 1) event.preventDefault();
        }}
        onClick={follow}
        onAuxClick={follow}
        aria-busy={!!opening}
        aria-disabled={!!opening}
      >
        查看原稿
      </button>
    </div>
  );
}

export function Composer({
  verified,
  openSource,
  recheckSource,
  convertText,
  projectEnabled,
  projectReady,
  onProject,
  practice,
  list,
  available,
  executionReady,
  onRecheck,
  sessionReady,
  unavailable,
  pending,
  navigate,
  onStart,
  draft,
  onDraft,
  recovery,
  materials,
}: {
  verified?: TextVersion | null;
  openSource: OpenSource;
  recheckSource: () => void;
  convertText: (source: TextSource) => void;
  list?: WorkList;
  available: boolean;
  practice: PracticeTools;
  executionReady: boolean;
  onRecheck: () => void;
  sessionReady: boolean;
  unavailable: boolean;
  pending?: string;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  recovery: ReactNode;
  materials: MaterialDraft;
  navigate: Navigate;
  projectEnabled: boolean;
  projectReady: boolean;
  onProject: (input: TaskInput, mode: 'save' | 'real' | 'mock') => void;
  onStart: (input: Omit<WorkInput, 'requestId'>) => void;
}) {
  const { instruction, exampleId, previous, textSource, joinProject } = draft;
  const project = draft.project;
  const folders = draft.directories ?? [];
  const selected = folders.map((path) => path.trim()).filter(Boolean);
  function selectFolder(path?: string) {
    if (pending || textSource || (path && path === folders[0])) return;
    setIssue(undefined);
    onDraft({ ...draft, directories: path ? [path] : undefined, project: undefined });
    input.current?.focus();
  }
  const [issue, setIssue] = useState<{ field: string; message: string }>();
  const enabled = project ? projectEnabled : available;
  function changeProject(next: ProjectDraft) {
    setIssue(undefined);
    onDraft({ ...draft, project: { ...next, requestId: undefined } });
  }
  function saveProject(saveOnly: boolean) {
    if (!project?.location || pending || selection.incomplete) return;
    try {
      const data = parseTaskInput({
        goal: instruction.trim(),
        workspace_mode: project.location,
        repository_path: selected[0] ?? '',
      });
      setIssue(undefined);
      onProject(data, saveOnly ? 'save' : mode === 'demo' ? 'mock' : 'real');
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const messages: Record<string, string> = {
        goal: instruction.trim() ? '修改已有项目的目标最多可写 4,000 字，请精简后再试。' : '请填写目标',
        repository_path: '请填写本机项目目录的完整路径。',
      };
      const field = Object.keys(error.fields ?? {})[0] ?? 'goal';
      setIssue({ field, message: messages[field] ?? error.message });
      const target = document.getElementById(field === 'goal' ? 'instruction' : field);
      target?.focus();
    }
  }
  const { editedSample, edit, selectedExample } = sampleFor(draft, list);
  const [mode, setMode] = useState<WorkMode>('demo');
  const input = useRef<HTMLTextAreaElement>(null);
  const locked = !list || unavailable || list.busy || !!pending;
  const active = list?.works.find((work) => work.id === list.activeWorkId);
  const selection = useMaterials(materials, mode, !!pending);
  const practices = usePractices({ tools: practice, mode, disabled: !!pending });
  const conflict = practiceConflict(practices.current, verified);
  const [requireNoSubagents, setRequireNoSubagents] = useState(false);
  const valid =
    !(mode === 'codex' && requireNoSubagents) &&
    !locked &&
    !selection.blocked &&
    (!textSource || (!!verified && (!textSource.project || !!joinProject))) &&
    (!folders.length || !!project?.location) &&
    validInstruction(instruction) &&
    (mode === 'demo' || enabled) &&
    (!project || (projectReady && selected.length === 1 && !practice.selected)) &&
    (!practice.selected || (!!practices.current?.project && practices.current.mode === mode && !conflict));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid) return;
    if (project) return saveProject(false);
    onStart({
      instruction: instruction.trim(),
      ...(textSource ? { textSource } : {}),
      ...(selected.length ? { directories: selected } : {}),
      mode,
      ...(mode === 'demo' && selectedExample ? { exampleId: selectedExample } : {}),
    });
  }
  return (
    <section className="composer-page">
      <div className="page-heading home-heading">
        <h1>
          <label htmlFor="instruction">你想完成什么？</label>
        </h1>
        {previous && !project && (
          <button
            className="plain-link"
            disabled={!!pending}
            type="button"
            onClick={() => {
              onDraft({ instruction: previous, directories: draft.directories, textSource, joinProject });
              input.current?.focus();
            }}
          >
            恢复原文
          </button>
        )}
      </div>
      {list?.busy && list.activeWorkId && (
        <div className="notice busy-note" role="status">
          <Icon name="info" />
          <p>
            {active?.state === 'interrupted'
              ? '上次工作已中断，尚未确认本机资源已释放。暂时不能开始新工作。'
              : '已有工作在进行，结束后可以开始新工作。'}
          </p>
          <Link href={workHref(list.activeWorkId)} navigate={navigate} className="plain-link">
            查看当前工作
          </Link>
        </div>
      )}
      <form onSubmit={submit} noValidate className="compose-form" {...selection.drag}>
        <textarea
          id="instruction"
          ref={input}
          rows={3}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          aria-invalid={issue?.field === 'goal' || instruction.length > instructionLimit}
          aria-describedby="mode-note instruction-limit"
          placeholder="比如，写一封周末换书会邀请，附上雨天安排。"
          value={instruction}
          readOnly={!!pending}
          onChange={(event) => {
            setIssue(undefined);
            onDraft({
              instruction: event.target.value,
              textSource,
              joinProject,
              previous,
              editedId: exampleId ?? draft.editedId,
              project: draft.project && { location: draft.project.location },
              directories: draft.directories,
            });
          }}
          onKeyDown={submitShortcut}
        />
        <LimitNotice id="instruction-limit" text={instruction} />
        {textSource && (
          <div className="text-material" role="group" aria-label="选用的文字材料">
            <span>选用的材料{mode === 'demo' && ' · 演示不会提供给助手'}</span>
            {verified === undefined ? (
              <span>正在核对原稿…</span>
            ) : (
              <TextOrigin source={verified} list={list} openSource={openSource} />
            )}
            {verified?.project && (
              <label>
                <input
                  type="checkbox"
                  checked={!!joinProject}
                  disabled={!!pending}
                  onChange={(event) =>
                    onDraft({ ...draft, joinProject: event.target.checked ? true : undefined })
                  }
                />
                同意将新工作加入「{verified.project}」
              </label>
            )}
            {verified === null && (
              <span role="alert">请先重新核对原稿。若仍无法查看，请检查项目和权限，或移除材料后继续。</span>
            )}
            <div className="text-material-actions">
              {verified === null && (
                <button type="button" className="plain-link" disabled={!!pending} onClick={recheckSource}>
                  重新核对原稿
                </button>
              )}
              <button
                type="button"
                className="plain-link"
                disabled={!!pending || !verified}
                onClick={() => convertText(textSource)}
              >
                转为普通文字
              </button>
              <button
                type="button"
                className="plain-link"
                disabled={!!pending}
                onClick={() => {
                  onDraft({ ...draft, textSource: undefined, joinProject: undefined });
                  input.current?.focus();
                }}
              >
                移除
              </button>
            </div>
          </div>
        )}
        {!folders.length && practices.picker}
        {conflict && <p role="alert">做法与文字材料的项目不同。请移除做法或移除材料后再试。</p>}
        <div className="compose-inputs">
          {selection.picker}
          <div className="workspace-choice">
            <FolderButton
              path={folders[0]}
              icon={<Icon name="folder" />}
              disabled={!!pending || !!practice.selected || !!textSource}
              onChoose={selectFolder}
            />
            {folders.length > 0 && (
              <>
                <button
                  type="button"
                  className="plain-link remove-path"
                  aria-label="移除工作目录"
                  disabled={!!pending}
                  onClick={() => selectFolder()}
                >
                  ×
                </button>
                <WorkspaceSelect
                  value={project?.location}
                  disabled={!!pending}
                  onSelect={(location) => changeProject({ location })}
                />
              </>
            )}
          </div>
          {project?.location && (
            <button
              type="button"
              className="plain-link quick-save"
              disabled={!!pending || !!selection.incomplete}
              onClick={() => saveProject(true)}
            >
              {pending === 'project' ? '保存中…' : '保存草稿'}
            </button>
          )}
          {project?.location && issue && (
            <p role="alert" className="field-error">
              请修正输入。{issue.message}
            </p>
          )}
        </div>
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
              disabled={!enabled || !!pending}
              title={
                !sessionReady ? '正在检查本机能力' : enabled ? '使用本机登录的 Codex' : '本机尚未开启 Codex'
              }
              onClick={() => setMode('codex')}
            >
              本机 Codex
            </button>
          </div>
          {mode === 'codex' && (
            <label>
              <input
                type="checkbox"
                checked={requireNoSubagents}
                disabled={!!pending}
                onChange={(event) => setRequireNoSubagents(event.target.checked)}
              />
              必须禁止原生子助手
              {requireNoSubagents && <span role="alert">当前执行方式无法保证该限制，不能启动。</span>}
            </label>
          )}
          <div className="compose-submit">
            {instruction.length > 0 && (
              <span className="character-count">
                {instruction.length} / {instructionLimit}
              </span>
            )}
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
      <p
        className="mode-note"
        id="mode-note"
        role="status"
        hidden={mode === 'demo' && materials.files.length > 0}
      >
        <Icon name="info" />
        {project ? (
          mode === 'demo' ? (
            '演示只模拟处理过程，不读取项目或执行命令。'
          ) : project.location === 'local' ? (
            '仅限可信目录。文件直接在原目录修改，停止不会撤销已写入的内容。'
          ) : (
            '仅限可信的本机项目。Worktree 从当前提交开始，不带入未提交修改。独立副本不提供沙箱隔离，保留 Codex 原生权限限制。验收后不会自动改写原目录。'
          )
        ) : mode === 'codex' ? (
          available ? (
            'Codex 会在本机独立目录中工作并核对生成的文件。请只提交可信内容。'
          ) : (
            '本机 Codex 暂不可用。请检查连接或选择演示。'
          )
        ) : !sessionReady ? (
          '正在检查本机能否使用 Codex…'
        ) : (
          <span>
            {edit
              ? '演示将按「' + edit + '」调整示例成果。'
              : exampleId
                ? '演示将展示预设成果。可在末尾加「精简一点」「提炼要点」「改成表格」。'
                : instruction.trim()
                  ? '演示只会摘录目标，生成待填写的行动卡。'
                  : '演示只生成行动卡或展示预设成果。'}
            {available ? '实际执行请选择「本机 Codex」。' : '本机 Codex 未启用。'}
          </span>
        )}
      </p>
      {!project && mode === 'demo' && editedSample && !exampleId && instruction && (
        <p className="mode-note">
          {!edit && '其他改写仅生成待填写的行动卡。'}
          <button
            className="plain-link"
            type="button"
            disabled={!!pending}
            onClick={() => {
              onDraft({
                directories: draft.directories,
                textSource,
                joinProject,
                instruction: editedSample.instruction,
                exampleId: editedSample.id,
                previous: previous ?? instruction,
              });
              input.current?.focus();
            }}
          >
            恢复示例
          </button>
        </p>
      )}
      {!enabled && sessionReady && !unavailable && (
        <details className="codex-help">
          <summary>为什么用不了本机 Codex？</summary>
          <p>
            {executionReady ? '执行可用，交付检查未通过。' : '本机执行尚未通过检查。'}请确认已登录
            Codex，并使用与当前版本匹配的本机检查记录。更新记录后请重启工作台。
          </p>
          <button className="plain-link" type="button" disabled={!!pending} onClick={onRecheck}>
            重新检查
          </button>
        </details>
      )}
      {recovery}
      {!project && (
        <>
          <section className="examples" aria-label="示例">
            <div className="section-heading">
              <h2>试试这些示例</h2>
              <span>点击填入，可编辑</span>
            </div>
            <div className="example-grid">
              {list?.examples.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className="example"
                  aria-current={exampleId === item.id ? 'true' : undefined}
                  disabled={!!pending}
                  onClick={() => {
                    onDraft({
                      directories: draft.directories,
                      textSource,
                      joinProject,
                      instruction: item.instruction,
                      exampleId: item.id,
                      previous: previous ?? (!exampleId && instruction ? instruction : undefined),
                    });
                    input.current?.focus();
                  }}
                >
                  <span className="example-icon">
                    <Icon name={categoryIcons[item.category] ?? 'file'} />
                  </span>
                  <span className="example-text">
                    <small>{item.category}</small>
                    <strong>{item.title}</strong>
                  </span>
                  <Icon name={exampleId === item.id ? 'check' : 'corner'} />
                </button>
              ))}
            </div>
            {!list && <p className="loading-note">正在读取示例…</p>}
          </section>
          <TryQuestions />
        </>
      )}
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
  previous: { attempt: WorkAttempt; version: number; label: string };
  current: { attempt: WorkAttempt; version: number; label: string; result: WorkResult };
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
          正在读取{previous.label}成果…
        </p>
      ) : 'error' in response ? (
        <div className="comparison-message">
          <p role="status">暂时无法读取{previous.label}成果。</p>
          <button
            type="button"
            className="plain-link"
            onClick={() => {
              panel.current?.focus({ preventScroll: true });
              setResponse(undefined);
              setRetry((count) => count + 1);
            }}
          >
            重新读取{previous.label}
          </button>
        </div>
      ) : (
        <ResultComparison previous={{ ...previous, result: response.result }} current={current} />
      )}
      <Link href={workHref(workId, previousId)} navigate={navigate} className="plain-link comparison-open">
        打开{previous.label}成果 <Icon name="arrow" />
      </Link>
    </div>
  );
}

function ReviewChecklist({ detail }: { detail: WorkDetail }) {
  const { history, current, result } = detail;
  if (!result) return null;
  const criteria = [
    ['原目标', history[0]?.instruction],
    ['沿用要求', current.requirements],
    ['本次要求', history.length > 1 ? current.instruction : undefined],
    ...result.outputs.map((file) => ['文件', file.name]),
  ];
  return (
    <details className="review-checklist" aria-label="对照要求">
      <summary>对照要求</summary>
      <p>勾选仅供本页核对，不会提交验收。</p>
      <div>
        {criteria.map(
          ([label, text], i) =>
            text && (
              <label key={i}>
                <input type="checkbox" />
                <span>
                  <strong>{label}</strong>
                  {text}
                </span>
              </label>
            ),
        )}
      </div>
    </details>
  );
}

function NativeAssistants({ steps }: { steps: WorkDetail['progress'] }) {
  const assistants = steps[0]?.assistants;
  if (!assistants?.length) return null;
  const numbers = new Map(assistants.map(({ id }, i) => [id, i + 1]));
  return (
    <details className="request-panel">
      <summary>
        Codex 子助手（{assistants.length}）· 仅可查看
        <Icon name="down" />
      </summary>
      {assistants.map(({ id, parent, status, result }) => (
        <div key={id}>
          <p>
            子助手 {numbers.get(id)} · {status}
            {parent && <small> · 由子助手 {numbers.get(parent)} 委派</small>}
          </p>
          {result && <p>{result}</p>}
        </div>
      ))}
    </details>
  );
}

function ProgressSteps({ steps }: { steps: WorkDetail['progress'] }) {
  return (
    <ol>
      {steps.map((step, index) => (
        <li key={index} className={`step step-${step.status}`}>
          <span
            className="step-symbol"
            role="img"
            aria-label={step.status === 'active' ? '进行中' : step.status === 'error' ? '异常' : '已完成'}
          >
            {step.status === 'complete' ? <Icon name="check" /> : step.status === 'error' ? '!' : <i />}
          </span>
          <span>{step.label}</span>
        </li>
      ))}
    </ol>
  );
}

function Progress({
  detail,
  control,
  message,
}: {
  detail: WorkDetail;
  control?: ReactNode;
  message?: string;
}) {
  const running = detail.current.state === 'running';
  const steps = [...detail.progress].reverse();
  const split = steps.length > 3;
  return (
    <section className={running ? 'timeline run-progress' : 'timeline'} aria-label="工作进展">
      <header className="progress-heading">
        <h2>工作进展</h2>
        {control}
      </header>
      {message && <p role="status">{message}</p>}
      <div aria-live={running ? 'polite' : 'off'}>
        {steps.length ? <ProgressSteps steps={split ? steps.slice(0, 2) : steps} /> : <p>尚无进度记录。</p>}
      </div>
      {split && (
        <details className="progress-log">
          <summary>
            更多步骤（{steps.length - 2}）<Icon name="down" />
          </summary>
          <ProgressSteps steps={steps.slice(2)} />
        </details>
      )}
    </section>
  );
}

const instructionLimit = 4000;

function validInstruction(text: string) {
  return text.length <= instructionLimit && Boolean(text.trim());
}

function LimitNotice({ id, text }: { id: string; text: string }) {
  const extra = text.length - instructionLimit;
  return extra > 0 ? (
    <p id={id} role="alert" className="instruction-limit">
      超出 {extra} 个字符。全文已保留，请精简后再提交。
    </p>
  ) : null;
}

export type RevisionOptions = Pick<WorkChange, 'sourceRunId' | 'requirements' | 'once'>;

function RevisionSettings({
  history,
  options,
  requirements,
  onOptions,
  disabled,
}: {
  history: WorkAttempt[];
  options: RevisionOptions;
  requirements: string;
  onOptions: (changes: RevisionOptions) => void;
  disabled: boolean;
}) {
  const previous = history.slice(0, -1).map(({ id, state }, index) =>
    ['ready', 'accepted', 'rejected', 'retained'].includes(state) ? (
      <option key={id} value={id}>
        第 {index + 1} 次
      </option>
    ) : null,
  );
  const count = requirements.length;
  const selected = history.findIndex((item) => item.id === options.sourceRunId);
  return (
    <>
      <label className="revision-once">
        <input
          type="checkbox"
          disabled={disabled}
          checked={!!options.once}
          onChange={(e) => onOptions({ ...options, once: e.target.checked ? true : undefined })}
        />
        这条修改只用于本次
      </label>
      <details className="revision-settings">
        <summary>
          起稿版本与沿用要求 · {selected < 0 ? '最近可用成果' : '第 ' + (selected + 1) + ' 次'} ·{' '}
          {count ? count + ' 字' : '未设置'}
        </summary>
        {previous.some(Boolean) && (
          <label>
            起稿版本
            <select
              value={options.sourceRunId ?? ''}
              disabled={disabled}
              onChange={(e) => onOptions({ ...options, sourceRunId: e.target.value || undefined })}
            >
              <option value="">最近可用成果</option>
              {previous}
            </select>
          </label>
        )}
        <label htmlFor="requirements">沿用的要求</label>
        <p id="requirements-note">
          请保留仍然有效的补充要求，即使换了起稿版本也会沿用。编辑或清空不影响旧稿。
        </p>
        <textarea
          id="requirements"
          rows={3}
          value={requirements}
          readOnly={disabled}
          aria-describedby="requirements-note"
          onChange={(e) => onOptions({ ...options, requirements: e.target.value })}
        />
        <button
          type="button"
          className="button button-quiet"
          disabled={disabled || !count}
          onClick={() => onOptions({ ...options, requirements: '' })}
        >
          清空沿用要求
        </button>
      </details>
      {count > instructionLimit && (
        <p className="quote-notice" role="alert">
          沿用的要求超出 {count - instructionLimit} 字，请展开并精简后再提交。
        </p>
      )}
    </>
  );
}

function revisionNote(state: WorkState, demo: boolean) {
  if (state === 'ready') return '提交后会保留原稿，开始新的一版。';
  if (state === 'accepted')
    return demo ? '提交后会另做一版，保留这一版和你的确认。' : '提交后会另做一版，保留这一版和你的验收决定。';
  return '提交后会按新要求再做一次，保留之前的记录。';
}

export function WorkView({
  list,
  openSource,
  practice,
  detail,
  loadHandoff,
  organize,
  onRespond,
  navigate,
  pending,
  onAction,
  refreshError,
  revision,
  onRevision,
  materials,
  options,
  onOptions,
}: {
  list?: WorkList;
  detail: WorkDetail;
  openSource: OpenSource;
  loadHandoff: HandoffLoader;
  organize: ReactNode;
  onRespond: Respond;
  navigate: Navigate;
  practice: PracticeTools;
  pending?: string;
  onAction: RunAction;
  refreshError: boolean;
  revision: string;
  onRevision: (draft: string) => void;
  materials: MaterialDraft;
  options: RevisionOptions;
  onOptions: (options: RevisionOptions) => void;
}) {
  const { work, current, result, history, notice, actions } = detail;
  const [editor, setEditor] = useState<'revise' | 'cleanup'>();
  const [compareOpen, setCompareOpen] = useState(false);
  const [openDownload, setOpenDownload] = useState(false);
  const [lastQuote, setLastQuote] = useState('');
  const [quoteNotice, setQuoteNotice] = useState('');
  const revisionInput = useRef<HTMLTextAreaElement>(null);
  const reviseButton = useRef<HTMLButtonElement>(null);
  const downloadButton = useRef<HTMLButtonElement>(null);
  const latest = current.id === work.latestRunId;
  const demo = work.mode === 'demo';
  const busy = !!pending || refreshError;
  const selection = useMaterials(materials, work.mode, busy);

  const running = current.state === 'running';
  const [initialNote] = useState(!!revision);
  const statusMessage =
    pending === 'cancel'
      ? refreshError
        ? '等待停止确认。下次读取时会重新核对工作状态。'
        : '等待停止确认，结果会自动更新。'
      : refreshError
        ? '暂时无法确认当前状态，以下是上次读取的进展。'
        : undefined;
  const can = (action: WorkAction) => actions.includes(action);
  const version = history.findIndex((attempt) => attempt.id === current.id) + 1;
  const canRevise = latest && can('revise');
  const canAccept = latest && can('accept');
  const editing = editor === 'revise' && canRevise;
  const requirements = options.requirements ?? detail.nextRequirements ?? '';
  const canSubmitRevision =
    !busy && !selection.blocked && validInstruction(revision) && requirements.length <= instructionLimit;
  const parent = history.findIndex((item) => item.id === current.parentRunId);
  const [comparisonId, setComparisonId] = useState<string>();
  const earlier = history
    .slice(0, Math.max(0, version - 1))
    .flatMap((attempt, index) =>
      ['ready', 'accepted', 'rejected', 'retained'].includes(attempt.state)
        ? [{ attempt, version: index + 1 }]
        : [],
    )
    .reverse();
  const previous = earlier.find((item) => item.attempt.id === comparisonId) ?? earlier[0];

  function closeRevision() {
    setEditor(undefined);
    setQuoteNotice('');
    requestAnimationFrame(() => reviseButton.current?.focus());
  }

  function focusDraft() {
    requestAnimationFrame(() => {
      const field = revisionInput.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
      field.form?.scrollIntoView({ block: 'nearest' });
    });
  }

  function quote({ name, excerpt, position }: ResultReference) {
    if (!canRevise || busy) return;
    const source = name ? (excerpt ? '文件选段' : '整份文件') + ' · ' + name : '正文选段';
    const reference =
      `【第 ${version} 次 · ${source}${position ? ' · ' + position : ''}】` +
      (excerpt ? `\n「${excerpt}」` : '');
    const addition = (revision ? '\n' : '') + reference;
    const remaining = instructionLimit - revision.length - addition.length;
    setEditor('revise');
    if (revision.includes(reference)) {
      setQuoteNotice('已引用这项内容，无需重复添加。');
    } else if (remaining < 0) {
      setQuoteNotice(
        `加上引用会超过 ${instructionLimit} 个字符。草稿已保留，请至少精简 ${-remaining} 个字符。`,
      );
    } else {
      const added = remaining ? addition + '\n' : addition;
      setQuoteNotice('');
      setLastQuote(added);
      onRevision(revision + added);
    }
    focusDraft();
  }

  function download(choice: DownloadChoice) {
    if (openDownload) downloadButton.current?.focus();
    setOpenDownload(false);
    onAction('download', undefined, choice);
  }

  return (
    <section className="work-page">
      <div className="work-heading">
        <HandoffPanel key={current.state} detail={detail} version={version} busy={busy} load={loadHandoff} />
        <div className="work-meta" role="status">
          <span className="mode-flag">{modeLabel(work.mode, current.driverName)}</span>
          {status(current.state, work.mode, canAccept && !editing && !refreshError)}
          {current.state === 'accepted' && !can('download') && <span className="work-state">暂不可下载</span>}
          {work.archivedAt && (
            <span className="archived-label">
              <Icon name="archive" />
              已归档
            </span>
          )}
        </div>
        <h1>{workTitle(work.title)}</h1>
        {organize}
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
          {running && (
            <Progress
              detail={detail}
              message={statusMessage}
              control={
                latest &&
                can('cancel') && (
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() => onAction('cancel')}
                  >
                    <Icon name="stop" />
                    停止工作
                  </button>
                )
              }
            />
          )}
          {running && latest && detail.interactions && (
            <InteractionPanel
              view={detail.interactions}
              runId={current.id}
              disabled={busy}
              respond={onRespond}
            />
          )}
          {running && latest && (
            <details className="request-panel running-note" open={initialNote}>
              <summary>先记下补充要求</summary>
              <label htmlFor="next-note">补充要求</label>
              <textarea
                id="next-note"
                rows={3}
                aria-describedby="next-note-help"
                value={revision}
                onChange={(event) => onRevision(event.target.value)}
              />
              <p id="next-note-help">
                草稿不会改变当前工作。结束后，点「继续修改」核对并发送。
                {revision.length > instructionLimit &&
                  `已超出 ${revision.length - instructionLimit} 个字符，请精简。`}
              </p>
            </details>
          )}
          {!running && canRevise && !editing && revision && (
            <p className="revision-caption" role="status">
              有未发送的补充要求，可在「继续修改」中接着编辑。
            </p>
          )}
          <details className="request-panel">
            <summary>
              <Icon name="work" />
              {version === 1 ? '工作要求' : '最初的要求'}
              <Icon name="down" />
            </summary>
            <p>{history[0]?.instruction ?? current.instruction}</p>
            {current.requirements && (
              <p>
                <strong>沿用的要求</strong>
                <br />
                {current.requirements}
              </p>
            )}
          </details>
          {detail.textMaterial && (
            <div className="text-material" role="group" aria-label="本次文字材料">
              <span>
                已选文字材料 ·{' '}
                {
                  {
                    not_provided: work.mode === 'demo' ? '尚未提供给助手，演示不会发送' : '尚未提供给助手',
                    provided: '已提供给助手',
                    unknown: '无法确认是否已提供给助手',
                  }[detail.textMaterial.delivery]
                }
              </span>
              <TextOrigin
                source={refreshError ? undefined : detail.textMaterial.source}
                list={list}
                openSource={openSource}
              />
            </div>
          )}
          {version > 1 && (
            <p className="revision-caption">
              <strong>本次要求</strong>
              <span>{current.instruction}</span>
              {parent >= 0 && parent !== version - 2 && <small>从第 {parent + 1} 次成果起稿</small>}
            </p>
          )}
          {!refreshError && <NativeAssistants key={current.id} steps={detail.progress} />}
          <section className="result-panel" aria-labelledby="result-heading" hidden={running && !result}>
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
                  {earlier.length > 1 ? '与其他版本对照' : '与上一版成果对照'} <Icon name="down" />
                </summary>
                {earlier.length > 1 && (
                  <label className="comparison-picker">
                    对照版本
                    <select value={previous.attempt.id} onChange={(e) => setComparisonId(e.target.value)}>
                      {earlier.map((item) => (
                        <option key={item.attempt.id} value={item.attempt.id}>
                          第 {item.version} 次
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {compareOpen && (
                  <PreviousResult
                    key={previous.attempt.id}
                    workId={work.id}
                    previous={{ ...previous, label: previous === earlier[0] ? '上一版' : '对照版' }}
                    current={{ attempt: current, version, result, label: latest ? '最新版' : '当前查看' }}
                    navigate={navigate}
                  />
                )}
              </details>
            )}
            {result ? (
              <ResultContent
                result={result}
                preferSummary={demo && version > 1}
                onReuse={can('download') ? (name) => download({ kind: 'reuse', name }) : undefined}
                onQuote={canRevise ? quote : undefined}
                busy={busy}
              />
            ) : (
              <div className="empty-state result-empty">
                <Icon name="file" />
                <strong>这次没有可读成果</strong>
                {canRevise && <p>选择「继续修改」，补充要求后再试。</p>}
              </div>
            )}
          </section>
          {!editing && actions.some((action) => action !== 'download' && action !== 'cancel') && (
            <div className={editor === 'cleanup' ? 'work-actions' : 'work-actions docked'}>
              {(['archive', 'restore', 'reject', 'cleanup'] as const).filter(can).map((action) => (
                <button
                  type="button"
                  className="button button-quiet"
                  key={action}
                  disabled={busy}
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
                    onClick={() => setEditor('revise')}
                  >
                    <Icon name="pen" />
                    继续修改
                  </button>
                )}
                {canAccept && (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busy}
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
              {...(!demo && selection.drag)}
              onSubmit={(event) => {
                event.preventDefault();
                if (canSubmitRevision) onAction('revise', revision.trim());
              }}
            >
              <label htmlFor="revision">这次想改什么？</label>
              <p id="revision-note">
                {revisionNote(current.state, demo)}
                {demo && '演示可试「精简一点」「提炼要点」或「改成表格」。'}
              </p>
              <textarea
                ref={revisionInput}
                id="revision"
                rows={Math.min(8, Math.max(3, revision.split('\n').length + 1))}
                autoFocus
                readOnly={!!pending}
                aria-invalid={revision.length > instructionLimit}
                aria-describedby="revision-note revision-limit"
                aria-keyshortcuts="Control+Enter Meta+Enter Escape"
                placeholder="写下要调整或补充的地方…"
                value={revision}
                onChange={(event) => {
                  setQuoteNotice('');
                  onRevision(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !pending && !event.nativeEvent.isComposing) closeRevision();
                  else submitShortcut(event);
                }}
              />
              <LimitNotice id="revision-limit" text={revision} />
              <Practices workId={work.id} tools={practice} mode={work.mode} disabled={busy} />
              {!demo && selection.picker}
              {quoteNotice && (
                <p className="quote-notice" role="status">
                  {quoteNotice}
                </p>
              )}
              <RevisionSettings
                history={history}
                options={options}
                requirements={requirements}
                onOptions={onOptions}
                disabled={busy}
              />
              <div className="revision-actions">
                <span>
                  {revision.length} / {instructionLimit}
                </span>
                {lastQuote && revision.includes(lastQuote) && (
                  <button
                    type="button"
                    className="button button-quiet"
                    disabled={busy}
                    onClick={() => {
                      const keepLineBreak = lastQuote.startsWith('\n') && !revision.endsWith(lastQuote);
                      onRevision(revision.replace(lastQuote, keepLineBreak ? '\n' : ''));
                      setLastQuote('');
                      setQuoteNotice('');
                      focusDraft();
                    }}
                  >
                    撤回引用
                  </button>
                )}
                <button type="button" className="button button-quiet" disabled={busy} onClick={closeRevision}>
                  收起
                </button>
                <button type="submit" className="button button-primary" disabled={!canSubmitRevision}>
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
          {pending && pending !== 'cancel' && (
            <p className="pending-label" role="status">
              正在处理…
            </p>
          )}
        </div>
        <aside className="work-side" aria-label="进展和历史">
          <PracticeFeedback
            workId={work.id}
            attempt={current}
            tools={practice}
            disabled={busy}
            canRate={latest && !running && !editing}
          />
          {current.state === 'accepted' && can('download') && !editing && (
            <Practices
              tools={practice}
              mode={work.mode}
              disabled={busy}
              workId={work.id}
              saveRun={current.id}
            />
          )}
          {canAccept && !editing && !refreshError && <ReviewChecklist detail={detail} />}
          {!running && <Progress detail={detail} />}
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
