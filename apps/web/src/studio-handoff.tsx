import { useEffect, useRef, useState } from 'react';
import type { Handoff, WorkDetail } from '../../server/src/work-contract';
import { downloadBlob } from './studio-content';
import './studio-handoff.css';

export type HandoffLoader = (detail: WorkDetail, include: boolean, signal: AbortSignal) => Promise<Handoff>;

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
          '工作交接-第' + version + '次.aw.json',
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
            {detail.work.mode === 'demo' ? '演示' : '本机 Codex'} · 第 {version} 次
          </strong>
          {snapshot && (
            <>
              <dl>
                <dt>最初目标</dt>
                <dd>{snapshot.goal}</dd>
                {version > 1 && (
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
                    <dd>第 {detail.history.findIndex((item) => item.id === snapshot.parentRunId) + 1} 次</dd>
                  </>
                )}
                {snapshot.decisions.length > 0 && (
                  <>
                    <dt>已有决定</dt>
                    <dd>
                      {snapshot.decisions
                        .map((item) => {
                          const number =
                            detail.history.findIndex((attempt) => attempt.id === item.attemptId) + 1;
                          const accepted = snapshot.mode === 'demo' ? '演示已确认' : '已验收';
                          return (
                            '第 ' +
                            number +
                            ' 次' +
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
              <p>
                包含要求、截至这版的决定与关键轨迹，不含原始附件和会话。请核对文字后再分享，已交出的副本无法撤回。
              </p>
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
            <button
              type="button"
              className="button button-primary"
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
