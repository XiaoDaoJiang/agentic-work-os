import { useEffect, useRef, useState, useMemo } from 'react';
import type {
  WorkDetail,
  WorkOrganizationData,
  WorkOrganizationDetail,
  WorkReference,
  WorkSummary,
} from '../../server/src/work-contract';
import { ancestors, neighbors, pathOf, type Organizing } from './studio-grouping';
import { workHref } from './work-location';
import './studio-organization.css';

type Read = <T>(path: string, options?: RequestInit) => Promise<T>;
type Write = (path: string, change: unknown) => Promise<WorkOrganizationDetail>;

type Draft = { project: string; parentId: string; tags: string; directories: string; revision: number };

export function useOrganizationDrafts() {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  return (id: string) => ({
    draft: drafts[id],
    remember: (value?: Draft) =>
      setDrafts((previous) => {
        if (previous[id] !== drafts[id]) return previous;
        const next = { ...previous };
        if (value) next[id] = value;
        else delete next[id];
        return next;
      }),
  });
}

export function useOrganization(size: number, read: Read) {
  const [index, setIndex] = useState<Organizing>(new Map());
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!size) return;
    const controller = new AbortController();
    void read<WorkOrganizationData[]>('/api/work-organization', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    })
      .then((rows) => {
        if (controller.signal.aborted) return;
        setIndex(new Map(rows.map((item) => [item.workId, item])));
        setError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [size, read, reload]);
  return useMemo(() => ({ index, error, refresh: () => setReload((value) => value + 1) }), [index, error]);
}

type Controls = {
  draft?: Draft;
  remember: (value?: Draft) => void;
  work: WorkSummary;
  works: WorkSummary[];
  index: Organizing;
  read: Read;
  write: Write;
  refresh: () => void;
  frozen: boolean;
  navigate: (href: string) => void;
};

const label = (work: WorkSummary) =>
  [work.title, work.distinction, work.archivedAt ? '已归档' : ''].filter(Boolean).join(' · ');
const message = (error: unknown) =>
  error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : '无法读取关联，请检查连接后重试。';
const parts = (value: string, separator: RegExp) =>
  value
    .split(separator)
    .map((v) => v.trim())
    .filter(Boolean);

function Attachment({
  work,
  works,
  index,
  read,
  save,
  busy,
}: Pick<Controls, 'work' | 'works' | 'index' | 'read'> & {
  save: (body: object) => Promise<void>;
  busy: boolean;
}) {
  const [target, setTarget] = useState('');
  const [versions, setVersions] = useState<{ id: string; version: number }[]>();
  const [attempt, setAttempt] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [failure, setFailure] = useState('');
  const foreign = (index.get(work.id)?.project ?? '') !== (index.get(target)?.project ?? '');
  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    read<WorkDetail>('/api/works/' + encodeURIComponent(target), {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    })
      .then((detail) => {
        if (controller.signal.aborted) return;
        const options = detail.history
          .flatMap((item, i) => {
            const readable =
              detail.work.mode === 'demo'
                ? ['ready', 'retained', 'rejected', 'accepted'].includes(item.state)
                : item.state === 'accepted';
            return readable ? [{ id: item.id, version: i + 1 }] : [];
          })
          .reverse();
        setVersions(options);
        setAttempt(options[0]?.id ?? '');
      })
      .catch((e) => {
        if (!controller.signal.aborted) setFailure(message(e));
      });
    return () => controller.abort();
  }, [target, read]);
  return (
    <fieldset disabled={busy} className="org-add">
      <legend>引用另一项工作的成果</legend>
      <div className="org-grid">
        <label>
          引用哪项工作
          <select
            value={target}
            onChange={(event) => {
              setVersions(undefined);
              setConfirmed(false);
              setAttempt('');
              setFailure('');
              setTarget(event.target.value);
            }}
          >
            <option value="">请选择工作</option>
            {works
              .filter((item) => item.id !== work.id)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {label(item)}
                </option>
              ))}
          </select>
        </label>
        <label>
          成果版本
          <select
            disabled={!versions?.length}
            value={attempt}
            onChange={(e) => {
              setConfirmed(false);
              setAttempt(e.target.value);
            }}
          >
            {versions?.length ? (
              versions.map((item) => (
                <option key={item.id} value={item.id}>
                  第 {item.version} 次
                </option>
              ))
            ) : (
              <option value="">{target && !versions && !failure ? '读取中…' : '没有可选版本'}</option>
            )}
          </select>
        </label>
      </div>
      {failure && <p role="alert">{failure}</p>}
      {target && foreign && (
        <label className="org-consent">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          允许跨项目引用此版成果
        </label>
      )}
      <footer>
        <small>仅记录所选版本的出处，不会自动发给 Agent。</small>
        <button
          type="button"
          className="button button-primary"
          disabled={!attempt || (foreign && !confirmed)}
          onClick={() =>
            void save({
              add: { workId: target, attemptId: attempt },
              allowCrossProject: foreign && confirmed,
            })
          }
        >
          添加引用
        </button>
      </footer>
    </fieldset>
  );
}

function Relationship({
  row,
  index,
  works,
  navigate,
  frozen,
  remove,
}: Pick<Controls, 'index' | 'works' | 'navigate' | 'frozen'> & {
  row: WorkOrganizationDetail;
  remove: (ref: WorkReference) => void;
}) {
  const edges = neighbors(row, index);
  const byId = new Map(works.map((w) => [w.id, w]));
  function node(id: string, version?: number, attemptId?: string) {
    const item = byId.get(id);
    if (!item) return null;
    return (
      <button className="org-node" type="button" onClick={() => navigate(workHref(id, attemptId))}>
        {label(item)}
        {version && <small>第 {version} 次</small>}
      </button>
    );
  }
  return (
    <>
      <div className="org-map">
        <div>
          <h3>上级</h3>
          {edges.parent ? node(edges.parent) : <small>无上级</small>}
        </div>
        <span aria-hidden="true">→</span>
        <strong>{byId.get(row.workId)?.title}</strong>
        <span aria-hidden="true">→</span>
        <div>
          <h3>下级</h3>
          {edges.children.length ? (
            edges.children.map((id) => <div key={id}>{node(id)}</div>)
          ) : (
            <small>无下级</small>
          )}
        </div>
      </div>
      <div className="org-grid org-links">
        <div>
          <h3>引用的成果</h3>
          {!edges.references.length && <small>暂无可用引用</small>}
          {edges.references.map((ref) => (
            <div className="org-edge" key={ref.attemptId}>
              {node(ref.workId, ref.version, ref.attemptId)}
              {!frozen && (
                <button
                  type="button"
                  className="plain-link"
                  aria-label={'移除引用 ' + byId.get(ref.workId)?.title + ' 第 ' + ref.version + ' 次'}
                  onClick={() => remove(ref)}
                >
                  移除
                </button>
              )}
            </div>
          ))}
          {row.unavailable > 0 && <p>{row.unavailable} 份引用暂不可用，请核对项目和下载权限。</p>}
        </div>
        <div>
          <h3>引用本工作</h3>
          {!edges.backlinks.length && <small>暂无其他工作引用</small>}
          {edges.backlinks.map((ref) => (
            <div className="org-edge" key={ref.workId + ref.attemptId}>
              {node(ref.workId)}
              <small>引用了第 {ref.version} 次</small>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function Panel({ work, works, index, read, write, refresh, frozen, navigate, draft, remember }: Controls) {
  const endpoint = '/api/works/' + encodeURIComponent(work.id) + '/organization';
  const [row, setRow] = useState<WorkOrganizationDetail>();
  const [showLinks, setLinks] = useState(frozen);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const titles = new Map(works.map((w) => [w.id, w.title]));
  const parentPath = pathOf(work.id, index, titles);
  const edited = frozen ? undefined : draft;
  const stale = !!(edited && row && edited.revision !== row.revision);
  useEffect(() => {
    const abort = new AbortController();
    void read<WorkOrganizationDetail>(endpoint, {
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(20000)]),
    })
      .then((data) => {
        if (!abort.signal.aborted) setRow(data);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(message(e));
      });
    return () => abort.abort();
  }, [endpoint, read, reload]);
  async function save(values: object) {
    if (!row || busy || frozen || stale) return;
    setNotice('');
    setError('');
    setBusy(true);
    try {
      const next = await write(endpoint, { ...values, revision: row.revision });
      if (edited) remember(showLinks ? { ...edited, revision: next.revision } : undefined);
      setRow(next);
      setNotice(showLinks ? '已更新引用' : '已保存工作归属');
      refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="org-panel">
      <header>
        <h2>归属与关联</h2>
        <button
          className="button button-quiet"
          onClick={(e) => e.currentTarget.closest('dialog')?.close()}
          type="button"
        >
          关闭
        </button>
      </header>
      <p className="org-path">{[parentPath, label(work)].filter(Boolean).join(' / ')}</p>
      <nav aria-label="组织工作">
        <button
          className="button button-quiet"
          aria-pressed={!showLinks}
          onClick={() => {
            setLinks(false);
            setNotice('');
          }}
        >
          工作归属
        </button>
        <button
          className="button button-quiet"
          aria-pressed={showLinks}
          onClick={() => {
            setLinks(true);
            setNotice('');
          }}
        >
          关联图
        </button>
      </nav>
      {(error || stale) && (
        <div className="org-error" role="alert">
          {error || '工作归属已有变化，重新读取会放弃未保存修改。'}
          <button
            type="button"
            className="plain-link"
            onClick={() => {
              setError('');
              setNotice('');
              remember();
              setRow(undefined);
              setReload((n) => n + 1);
              refresh();
            }}
          >
            重新读取
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="org-saved">
          {notice}
        </p>
      )}
      {frozen && <p>当前仅供查看，请回到可编辑的最新版本管理关联。</p>}
      {!row && !error && <p role="status">正在读取工作归属…</p>}
      {row && (
        <>
          <form
            hidden={showLinks}
            key={row.workId + reload}
            onChange={(e) => {
              const data = new FormData(e.currentTarget);
              remember({
                project: String(data.get('project')),
                parentId: String(data.get('parentId')),
                tags: String(data.get('tags')),
                directories: String(data.get('directories')),
                revision: edited?.revision ?? row.revision,
              });
              setNotice('');
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              void save({
                project: data.get('project'),
                parentId: data.get('parentId') || null,
                tags: parts(String(data.get('tags')), /[,，\n]/),
                directories: parts(String(data.get('directories')), /\n/),
              });
            }}
          >
            <fieldset disabled={busy || frozen || stale}>
              <div className="org-grid">
                <label>
                  所属项目
                  <input
                    name="project"
                    list="org-projects"
                    defaultValue={edited?.project ?? row.project}
                    placeholder="可留空"
                  />
                </label>
                <datalist id="org-projects">
                  {[...new Set([...index.values()].map((item) => item.project).filter(Boolean))].map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
                <label>
                  上级工作
                  <select name="parentId" defaultValue={edited?.parentId ?? row.parentId ?? ''}>
                    <option value="">无上级</option>
                    {works
                      .filter((item) => item.id !== work.id && !ancestors(item.id, index).includes(work.id))
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {label(item)}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
              <label>
                关联目录
                <textarea
                  rows={3}
                  name="directories"
                  defaultValue={edited?.directories ?? row.directories.join('\n')}
                  placeholder="每行一个目录，可以多项工作共用"
                />
              </label>
              <small>目录只帮助定位，不会读取文件或授予访问权。</small>
              <label>
                标签
                <input
                  name="tags"
                  defaultValue={edited?.tags ?? row.tags.join('，')}
                  placeholder="用逗号分隔，例如 文案，待核对"
                />
              </label>
              {edited && edited.project.trim() !== row.project && (
                <p className="org-move-note">
                  切换项目会解除这项工作的所有引用与被引用关系，并停用由它保存的做法。返回原项目也不会自动恢复。已保存的成果和决定不变。
                </p>
              )}
              <footer>
                <small>上级和下级需要属于同一项目。</small>
                <button type="submit" className="button button-primary">
                  保存归属
                </button>
              </footer>
            </fieldset>
          </form>
          {showLinks && (
            <>
              <Relationship
                row={row}
                works={works}
                index={index}
                navigate={navigate}
                frozen={frozen || busy || stale}
                remove={(ref) => void save({ remove: ref })}
              />
              {!frozen && !stale && (
                <Attachment work={work} works={works} index={index} read={read} save={save} busy={busy} />
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function Organize(props: Controls) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = props.index.get(props.work.id);
  const parents = pathOf(props.work.id, props.index, new Map(props.works.map((w) => [w.id, w.title])));
  return (
    <div className="org-entry">
      <button
        type="button"
        className="plain-link"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        归属与关联
      </button>
      {current?.project && <span>{current.project}</span>}
      {current?.directories.map((path) => (
        <span key={path} title={path}>
          {path}
        </span>
      ))}
      {current?.parentId && parents && (
        <button
          type="button"
          className="org-parents plain-link"
          title={parents}
          onClick={() => props.navigate(workHref(current.parentId!))}
        >
          {parents}
        </button>
      )}
      {current?.tags.map((t) => (
        <span key={t}>#{t}</span>
      ))}
      <dialog className="org-dialog" ref={dialog} aria-label="归属与关联" onClose={() => setOpen(false)}>
        {open && (
          <Panel
            {...props}
            navigate={(href) => {
              dialog.current?.close();
              props.navigate(href);
            }}
          />
        )}
      </dialog>
    </div>
  );
}
