import { useEffect, useRef, useState } from 'react';
import type { Handoff, WorkDetail } from '../../server/src/work-contract';
import { downloadBlob } from './studio-content';
import { modeLabel } from './studio-grouping';
import { json, post } from './studio-request';
import './studio-handoff.css';

export type HandoffLoader = (detail: WorkDetail, include: boolean, signal: AbortSignal) => Promise<Handoff>;

type LinkState = { active: boolean; expiresAt?: number; includeResult?: boolean };

function TemporaryLink({ detail, include, busy }: { detail: WorkDetail; include: boolean; busy: boolean }) {
  const { work, current, packageHash } = detail;
  const path = '/api/works/' + encodeURIComponent(work.id) + '/link';
  const [info, setInfo] = useState<LinkState>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const disclosure = useRef<HTMLElement>(null);
  const instructions = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice) instructions.current?.scrollIntoView({ block: 'nearest' });
  }, [notice]);
  const [refresh, refreshNow] = useState(0);
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    json<LinkState>(path + '?runId=' + encodeURIComponent(current.id), {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
    }).then(
      (state) => {
        if (!controller.signal.aborted) setInfo(state);
      },
      () => {
        if (!controller.signal.aborted) setNotice('暂时不能确认授权状态。');
      },
    );
    return () => controller.abort();
  }, [path, current.id, refresh]);
  useEffect(() => {
    if (!info?.expiresAt) return;
    const timer = window.setTimeout(() => refreshNow((n) => n + 1), Math.max(1, info.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [info?.expiresAt]);
  async function update(action: 'issue' | 'revoke', trigger: HTMLButtonElement) {
    if (pending || !info) return;
    function returnToLink() {
      if (document.activeElement === trigger) disclosure.current?.focus();
    }
    const controller = request.current!;
    setNotice('');
    setPending(true);
    try {
      const body = {
        action,
        runId: current.id,
        ...(action === 'issue'
          ? { requestId: crypto.randomUUID(), packageHash, includeResult: include }
          : {}),
      };
      const response = await post<{ expiresAt?: number }>(
        path,
        body,
        AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
      );
      if (controller.signal.aborted) return;
      if (action === 'issue') {
        downloadBlob(new Blob([JSON.stringify(response)], { type: 'application/json' }), 'work.awlink');
        setInfo({ active: true, expiresAt: response.expiresAt, includeResult: include });
        setNotice('已生成关联文件，请只交给可信的本机 Agent。无需再下载交接包。');
      } else {
        returnToLink();
        setInfo({ active: false });
        setNotice('已撤回，旧关联不能再读取。');
      }
    } catch {
      if (!controller.signal.aborted) {
        returnToLink();
        setNotice('未能确认操作结果，请重新检查授权状态。');
        setInfo(undefined);
      }
    } finally {
      setPending(false);
    }
  }
  return (
    <details className="temporary-link">
      <summary ref={disclosure}>临时授权给本机 Agent</summary>
      <p>只允许读取本次交接范围，30 分钟后或服务重启即失效。撤回后不能再读取，已取走的内容无法收回。</p>
      {info?.active && (
        <p>
          当前授权{info.includeResult ? '含成果' : '仅含摘要与轨迹'}，到{' '}
          {new Date(info.expiresAt!).toLocaleTimeString()} 截止。重新生成将替换旧关联。
        </p>
      )}
      <div>
        <button
          type="button"
          className="button button-secondary"
          disabled={busy || !info}
          aria-disabled={pending || undefined}
          onClick={(event) => void update('issue', event.currentTarget)}
        >
          生成只读关联
        </button>
        {info?.active && (
          <button
            type="button"
            className="button button-quiet"
            aria-disabled={pending || undefined}
            onClick={(event) => void update('revoke', event.currentTarget)}
          >
            撤回授权
          </button>
        )}
        {!info && notice && (
          <button
            type="button"
            className="plain-link"
            onClick={() => {
              setNotice('');
              refreshNow((n) => n + 1);
            }}
          >
            检查授权状态
          </button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      <p ref={instructions}>
        让 Agent 在工作台安装目录执行 <code>node tools/aw.mjs current --link 关联文件路径</code>
      </p>
    </details>
  );
}

export function HandoffPanel({
  detail,
  version,
  busy,
  load,
}: {
  detail: WorkDetail;
  version: number;
  busy: boolean;
  load: HandoffLoader;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const inflight = useRef<AbortController | undefined>(undefined);
  const [preview, setPreview] = useState<Handoff>();
  const [include, setInclude] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(false);
  const canDownload = detail.actions.includes('download');
  const snapshot = preview?.snapshot;
  const attemptNumber = snapshot?.attemptNumber ?? version;
  const versions = snapshot && new Map(detail.history.map((item, index) => [item.id, index + 1]));
  const parent = snapshot?.parentVersion ?? (snapshot?.parentRunId && versions?.get(snapshot.parentRunId));
  useEffect(() => () => inflight.current?.abort(), []);
  async function fetchPack(save: boolean) {
    if (inflight.current || busy || (save && include && !canDownload)) return;
    const request = new AbortController();
    inflight.current = request;
    setError('');
    setLoading(true);
    setSaved(false);
    try {
      const pack = await load(
        detail,
        save && include,
        AbortSignal.any([request.signal, AbortSignal.timeout(30000)]),
      );
      if (request.signal.aborted || !dialog.current?.open) return;
      if (!save) setPreview(pack);
      else {
        downloadBlob(
          new Blob([JSON.stringify(pack)], { type: 'application/json;charset=utf-8' }),
          '工作交接-第' + (pack.snapshot.attemptNumber ?? version) + '次.aw.json',
        );
        setSaved(true);
      }
    } catch (err) {
      if (!request.signal.aborted)
        setError(
          err instanceof Error && !(err instanceof TypeError) && !(err instanceof DOMException)
            ? err.message
            : '暂时无法读取交接信息，请重试。',
        );
    } finally {
      if (inflight.current === request) {
        setLoading(false);
        inflight.current = undefined;
      }
    }
  }
  function close() {
    inflight.current?.abort();
    inflight.current = undefined;
    setPreview(undefined);
    setInclude(false);
    setError('');
    setLoading(false);
    setSaved(false);
  }
  return (
    <>
      <button
        type="button"
        className="plain-link handoff-open"
        aria-haspopup="dialog"
        disabled={busy}
        onClick={() => {
          dialog.current?.showModal();
          void fetchPack(false);
        }}
      >
        交接与轨迹
      </button>
      <dialog ref={dialog} className="handoff-dialog" onClose={close} aria-labelledby="handoff-title">
        <header>
          <h2 id="handoff-title">交接与轨迹</h2>
          <button
            type="button"
            className="button button-quiet"
            aria-label="关闭交接"
            onClick={() => dialog.current?.close()}
          >
            关闭
          </button>
        </header>
        <div className="handoff-body">
          <strong>
            {modeLabel(detail.work.mode, detail.current.driverName)} · 第 {attemptNumber} 次
          </strong>
          {snapshot && (
            <>
              <dl>
                <dt>最初目标</dt>
                <dd>{snapshot.goal}</dd>
                {attemptNumber > 1 && (
                  <>
                    <dt>本次要求</dt>
                    <dd>{snapshot.instruction}</dd>
                  </>
                )}
                {snapshot.requirements && (
                  <>
                    <dt>沿用要求</dt>
                    <dd>{snapshot.requirements}</dd>
                  </>
                )}
                {snapshot.once && (
                  <>
                    <dt>仅本次</dt>
                    <dd>本次要求不会自动沿用。</dd>
                  </>
                )}
                {snapshot.parentRunId && (
                  <>
                    <dt>起稿版本</dt>
                    <dd>{parent ? '第 ' + parent + ' 次' : '未记录版次'}</dd>
                  </>
                )}
                {snapshot.decisions.length > 0 && (
                  <>
                    <dt>已有决定</dt>
                    <dd>
                      {snapshot.decisions
                        .map((item) => {
                          const number = versions?.get(item.attemptId);
                          const accepted = snapshot.mode === 'demo' ? '演示已确认' : '已验收';
                          return (
                            (number ? '第 ' + number + ' 次' : '未记录版次 · ') +
                            { accepted, rejected: '已退回', retained: '已保留' }[item.state]
                          );
                        })
                        .join('、')}
                    </dd>
                  </>
                )}
              </dl>
              <h3>关键轨迹</h3>
              <ol>
                {preview.trace.map((f) => (
                  <li key={f.id}>
                    <time dateTime={f.at}>{new Date(f.at).toLocaleString('zh-CN', { hour12: false })}</time>
                    {f.summary}
                  </li>
                ))}
              </ol>
              <label>
                <input
                  type="checkbox"
                  disabled={loading || !canDownload}
                  checked={include && canDownload}
                  onChange={(event) => {
                    setInclude(event.target.checked);
                    setSaved(false);
                  }}
                />
                附上这版成果
              </label>
              {include && canDownload && detail.result && (
                <p>
                  {[
                    detail.result.summary.trim() ? '正文' : '',
                    ...detail.result.outputs.map((file) => file.name),
                  ]
                    .filter(Boolean)
                    .join('、')}
                </p>
              )}
              {!canDownload && <p>当前无权下载这版成果，只能交接摘要。</p>}
              <TemporaryLink
                detail={detail}
                include={include && canDownload}
                busy={loading || busy || (include && !canDownload)}
              />
              <p>包含要求、截至这版的决定与关键轨迹，不含原始附件和会话。请核对后再分享。</p>
            </>
          )}
          {loading && <p role="status">正在读取交接信息…</p>}
          {error && (
            <p role="alert">
              {error}{' '}
              <button
                type="button"
                className="plain-link"
                disabled={busy}
                onClick={() => {
                  setInclude(false);
                  void fetchPack(false);
                }}
              >
                重新读取交接信息
              </button>
            </p>
          )}
          {saved && <p role="status">已交给浏览器下载。可在新会话中提供这个交接包。</p>}
        </div>
        {snapshot && (
          <footer>
            <span>交接包是离线副本，无法撤回。</span>
            <button
              type="button"
              className="button button-secondary"
              disabled={loading || busy || (include && !canDownload)}
              onClick={() => void fetchPack(true)}
            >
              下载交接包
            </button>
          </footer>
        )}
      </dialog>
    </>
  );
}
