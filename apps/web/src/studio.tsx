import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type {
  WorkAction,
  WorkChange,
  WorkDetail,
  WorkInput,
  WorkList,
  WorkResult,
} from '../../server/src/work-contract';
import { saveResult } from './studio-content';
import type { DownloadChoice } from './studio-content';
import { Archive, Composer, Icon, Sidebar, WorkView, workTitle, type Draft } from './studio-view';
import { readRoute, workHref } from './work-location';
import './studio.css';

interface Session {
  session_token: string;
  real_execution: boolean;
  accept: boolean;
  accepted_delivery: boolean;
}

type WriteData = Omit<WorkInput, 'requestId'> | Omit<WorkChange, 'requestId'>;

interface Submission {
  scope: string;
  requestId: string;
  data: WriteData;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function draftShape(value: unknown): value is Draft {
  return (
    object(value) &&
    typeof value.instruction === 'string' &&
    (value.exampleId === undefined || typeof value.exampleId === 'string') &&
    (value.previous === undefined || typeof value.previous === 'string')
  );
}

function revisionShape(value: unknown): value is Record<string, string> {
  return object(value) && Object.values(value).every((text) => typeof text === 'string');
}

function submissionShape(value: unknown): value is Record<string, Submission> {
  return (
    object(value) &&
    Object.entries(value).every(([id, submission]) => {
      if (!object(submission) || submission.requestId !== id || typeof submission.scope !== 'string')
        return false;
      const { data, scope } = submission;
      if (!object(data) || typeof data.instruction !== 'string') return false;
      if (scope === 'create') return (data.mode === 'demo' || data.mode === 'codex') && draftShape(data);
      return (
        scope.startsWith('revise:') &&
        typeof data.runId === 'string' &&
        (data.packageHash === null || typeof data.packageHash === 'string')
      );
    })
  );
}

function useTabState<T>(name: string, initial: T, valid: (value: unknown) => value is T) {
  const key = `workos:studio:${name}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const stored: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      return valid(stored) ? stored : initial;
    } catch {
      return initial;
    }
  });
  return [
    value,
    (next: T) => {
      try {
        sessionStorage.setItem(key, JSON.stringify(next));
      } catch {
        // The current page can still edit and retry with browser storage disabled.
      }
      setValue(next);
    },
  ] as const;
}

class RequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

const knownRejection = new Set([
  'INVALID_INPUT',
  'IDEMPOTENCY_CONFLICT',
  'NOT_FOUND',
  'STALE_WORK_ATTEMPT',
  'PACKAGE_MISMATCH',
  'WORK_ACTION_UNAVAILABLE',
]);

let sessionRequest: Promise<Session> | null = null;
function openSession() {
  return (sessionRequest ??= json<Session>('/api/session', { signal: AbortSignal.timeout(10000) }).catch(
    (error) => {
      sessionRequest = null;
      throw error;
    },
  ));
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, cache: 'no-store' });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    if (error?.code === 'LOCAL_SESSION_REQUIRED' || response.status === 403) sessionRequest = null;
    if (error?.code === 'LOCAL_SESSION_REQUIRED') throw new Error('工作台已重启。请重新尝试刚才的操作。');
    if (error?.code === 'RESOURCE_HELD') throw new Error('上一项工作还没有确认停止，暂时不能开始新工作。');
    if (error?.code === 'CAPABILITY_DISABLED') throw new Error('本机 Codex 暂时不可用，请核对本机配置。');
    throw new RequestError(
      typeof error?.message === 'string' ? error.message : '暂时无法完成请求，请重试。',
      typeof error?.code === 'string' ? error.code : undefined,
    );
  }
  return response.json();
}

function message(error: unknown) {
  if (error instanceof DOMException && error.name === 'TimeoutError') return '本地服务响应超时，请稍后再试。';
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : '无法连接本地服务，请检查服务是否正在运行。';
}

const actionMessages: Partial<Record<WorkAction, string>> = {
  cancel: '已请求停止，正在等待本次工作结束。',
  cleanup: '已移走本地副本，原有成果和记录仍可查看。',
  download: '文件已交给浏览器下载。',
};

function App() {
  const [route, setRoute] = useState(readRoute);
  const [draft, setDraft] = useTabState<Draft>('draft', { instruction: '' }, draftShape);
  const [revisions, setRevisions] = useTabState('revisions', {}, revisionShape);
  const [submissions, setSubmissions] = useTabState('submissions', {}, submissionShape);
  const [list, setList] = useState<WorkList>();
  const [detail, setDetail] = useState<WorkDetail>();
  const [session, setSession] = useState<Session>();
  const [readError, setReadError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [sessionError, setSessionError] = useState('');
  const [actionError, setActionError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [pending, setPending] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const [sessionRefresh, setSessionRefresh] = useState(0);
  const reading = useRef(0);
  const navigation = useRef(0);
  const inFlight = useRef(false);
  const retryIds = useRef(new Map<string, string>());
  const main = useRef<HTMLElement>(null);
  const actionFocus = useRef<Element | null>(null);
  const focusPage = useRef(false);
  const { workId, runId, archive } = route;
  const submissionKey = workId ? `revise:${workId}` : 'create';
  const scopedSubmissions = Object.values(submissions).filter((entry) => entry.scope === submissionKey);
  const current =
    detail?.work.id === workId && detail.current.id === (runId ?? detail.work.latestRunId)
      ? detail
      : undefined;
  const listed = list?.works.find((work) => work.id === workId);
  const staleDetail = current && listed && listed.latestRunId !== current.work.latestRunId;
  const refreshError = Boolean(detailError || readError || staleDetail);
  const showRetry = workId
    ? current && current.current.id === current.work.latestRunId && !refreshError
    : !archive;
  const unconfirmed = showRetry ? scopedSubmissions.at(-1) : undefined;

  function refreshData() {
    reading.current++;
    setRefresh((value) => value + 1);
  }

  function focusMain() {
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  function navigate(href: string) {
    const url = new URL(href, window.location.href);
    if (url.search === window.location.search) {
      focusMain();
      return;
    }
    focusPage.current = true;
    navigation.current++;
    reading.current++;
    window.history.pushState(null, '', url);
    setRoute(readRoute());
    setActionError('');
    setFeedback('');
    setDetailError('');
  }

  useEffect(() => {
    function restoreRoute() {
      focusPage.current = true;
      navigation.current++;
      reading.current++;
      setRoute(readRoute());
      setActionError('');
      setFeedback('');
      setDetailError('');
    }
    window.addEventListener('popstate', restoreRoute);
    return () => window.removeEventListener('popstate', restoreRoute);
  }, []);

  useEffect(() => {
    if (!focusPage.current) return;
    focusMain();
    focusPage.current = false;
  }, [route]);

  useEffect(() => {
    if (
      !pending &&
      (actionError || feedback) &&
      document.activeElement === document.body &&
      actionFocus.current instanceof HTMLElement
    ) {
      actionFocus.current.focus({ preventScroll: true });
    }
  }, [pending, actionError, feedback]);

  useEffect(() => {
    if (!feedback || feedback === actionMessages.cancel) return;
    const timer = window.setTimeout(() => setFeedback(''), 4000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    let mounted = true;
    openSession().then(
      (value) => {
        if (mounted) {
          setSession(value);
          setSessionError('');
        }
      },
      (error) => {
        if (mounted) {
          setSession(undefined);
          setSessionError(message(error));
        }
      },
    );
    return () => {
      mounted = false;
    };
  }, [sessionRefresh]);

  useEffect(() => {
    const { workId, runId } = route;
    const controller = new AbortController();
    const generation = reading.current;
    const live = () => !controller.signal.aborted && generation === reading.current;
    let timer: number | undefined;
    let displayed = '';
    async function read() {
      let delay = 4000;
      try {
        const options = { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]) };
        const next = await json<WorkList>('/api/works', options);
        if (!live()) return;
        setList(next);
        setReadError('');
        const selected = next.works.find((work) => work.id === workId);
        const version = JSON.stringify([selected, next.busy, next.activeWorkId]);
        if (selected?.state === 'running') delay = 850;
        if (workId && (version !== displayed || selected?.state === 'running')) {
          const value = await json<WorkDetail>(detailUrl(workId, runId), options);
          if (!live()) return;
          setDetail(value);
          setDetailError('');
          displayed = version;
        }
      } catch (error) {
        if (!live()) return;
        displayed = '';
        if (workId) setDetailError(message(error));
        else setReadError(message(error));
      }
      if (live()) timer = window.setTimeout(read, delay);
    }
    const onVisible = () => {
      if (!document.hidden) refreshData();
    };
    document.addEventListener('visibilitychange', onVisible);
    void read();
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [route, refresh]);

  async function write(
    path: string,
    data: WriteData,
    action: WorkAction | 'create',
    choice?: DownloadChoice,
  ) {
    if (inFlight.current) return;
    const tracked = action === 'create' || action === 'revise';
    const previous = tracked
      ? scopedSubmissions.find((entry) => JSON.stringify(entry.data) === JSON.stringify(data))
      : undefined;
    if (
      action === 'create' &&
      !previous &&
      scopedSubmissions.some((entry) => entry.data.instruction === data.instruction)
    ) {
      setActionError('这份要求的上次提交尚未确认。请重试原请求，或输入另一份要求。');
      return;
    }
    const key = JSON.stringify([path, data]);
    const requestId = (tracked ? previous?.requestId : retryIds.current.get(key)) ?? crypto.randomUUID();
    if (tracked) setSubmissions({ ...submissions, [requestId]: { scope: submissionKey, requestId, data } });
    else retryIds.current.set(key, requestId);
    inFlight.current = true;
    actionFocus.current = document.activeElement;
    setPending(action);
    setActionError('');
    setFeedback('');
    const destination = navigation.current;
    try {
      if (previous) sessionRequest = null;
      const value = await openSession();
      setSession(value);
      setSessionError('');
      const options = {
        method: 'POST',
        signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json', 'X-WorkOS-Session': value.session_token },
        body: JSON.stringify({ ...data, requestId }),
      };
      const next = choice
        ? await json<WorkResult>(path, options).then((result) => saveResult(result, choice))
        : await json<WorkDetail>(path, options);
      if (tracked) clearSubmission(requestId);
      else retryIds.current.delete(key);
      if (action === 'create' && draft.instruction.trim() === data.instruction) setDraft({ instruction: '' });
      if (action === 'revise' && 'runId' in data && revisions[data.runId]?.trim() === data.instruction) {
        saveRevision(data.runId, '');
      }
      if (navigation.current === destination) {
        if (next) {
          if (action === 'create' || action === 'revise') navigate(workHref(next.work.id));
          else focusMain();
          setDetail(next);
        }
        if (choice?.kind === 'copy')
          setFeedback(current?.result?.outputs.length ? '已复制总结。' : '已复制正文。');
        else if (action !== 'create') setFeedback(actionMessages[action] ?? '');
      }
      refreshData();
    } catch (error) {
      if (tracked && error instanceof RequestError && knownRejection.has(error.code ?? ''))
        clearSubmission(requestId);
      if (navigation.current === destination) setActionError(message(error));
      if (!sessionRequest) {
        setSession(undefined);
        setSessionRefresh((value) => value + 1);
      }
      refreshData();
    } finally {
      setPending(undefined);
      inFlight.current = false;
    }
  }

  function clearSubmission(requestId: string) {
    const next = { ...submissions };
    delete next[requestId];
    setSubmissions(next);
  }

  function saveRevision(attempt: string, instruction: string) {
    const next = { ...revisions };
    if (instruction) next[attempt] = instruction;
    else delete next[attempt];
    setRevisions(next);
  }

  function retrySubmission() {
    if (!unconfirmed) return;
    const path = workId ? `/api/works/${encodeURIComponent(workId)}/revise` : '/api/works';
    return write(path, unconfirmed.data, workId ? 'revise' : 'create');
  }

  function onAction(action: WorkAction, instruction?: string, choice?: DownloadChoice) {
    if (refreshError || !current?.actions.includes(action)) return;
    const data: Omit<WorkChange, 'requestId'> = {
      runId: current.current.id,
      packageHash: current.packageHash,
      ...(instruction === undefined ? {} : { instruction }),
    };
    return write(`/api/works/${encodeURIComponent(current.work.id)}/${action}`, data, action, choice);
  }

  function retryRead() {
    if (sessionError || !session) setSessionRefresh((value) => value + 1);
    refreshData();
  }

  const available = !!session?.real_execution && !!session.accept && !!session.accepted_delivery;
  const dataError = detailError || readError || sessionError;
  const retryMode = unconfirmed && ('mode' in unconfirmed.data ? unconfirmed.data.mode : listed?.mode);
  const announcement =
    feedback === actionMessages.cancel && current?.current.state !== 'running' ? '' : feedback;
  return (
    <div className="studio-shell">
      <a className="skip-link" href="#main">
        跳到主要内容
      </a>
      <Sidebar list={list} route={route} navigate={navigate} />
      <main className="studio-main" id="main" tabIndex={-1} ref={main}>
        <header className="topbar">
          <div className="breadcrumb">
            {workId ? (
              <>
                <Icon name="work" />
                <span>{current?.work.archivedAt ? '已归档' : '工作记录'}</span>
                {current && (
                  <>
                    <Icon name="chevron" />
                    <span>{workTitle(current.work.title)}</span>
                  </>
                )}
              </>
            ) : archive ? (
              <>
                <Icon name="archive" />
                <span>已归档</span>
              </>
            ) : (
              <>
                <Icon name="compose" />
                <span>新工作</span>
              </>
            )}
          </div>
          <div className="connection">
            <i className={dataError ? 'offline' : list ? 'online' : ''} />
            <span>{dataError ? '读取异常' : list ? '本地工作台' : '正在连接'}</span>
          </div>
        </header>
        <div className={workId ? 'page page-work' : 'page'}>
          {(actionError || dataError) && (
            <div className="notice notice-error" role="alert">
              <Icon name="info" />
              <p>{[actionError, dataError].filter(Boolean).join(' ')}</p>
              {dataError && (
                <button type="button" className="plain-link" onClick={retryRead}>
                  重新读取
                </button>
              )}
            </div>
          )}
          {unconfirmed && !pending && (
            <div className="notice" role="status">
              <Icon name="info" />
              <p>
                上次提交尚未确认。
                {retryMode && `重试会沿用原要求（${retryMode === 'demo' ? '演示' : '本机 Codex'}）。`}
              </p>
              <button
                type="button"
                className="plain-link"
                disabled={!retryMode || (retryMode === 'codex' && !available)}
                onClick={retrySubmission}
              >
                重试上次提交
              </button>
            </div>
          )}
          <div className="action-feedback" role="status">
            {!dataError && announcement}
          </div>
          {workId ? (
            current ? (
              <WorkView
                key={current.current.id}
                detail={current}
                navigate={navigate}
                pending={pending}
                onAction={onAction}
                revision={revisions[current.current.id] ?? ''}
                onRevision={(instruction) => saveRevision(current.current.id, instruction)}
                refreshError={refreshError}
              />
            ) : (
              !detailError && <p className="loading-note">正在读取工作…</p>
            )
          ) : archive ? (
            <Archive list={list} navigate={navigate} />
          ) : (
            <Composer
              list={list}
              available={available}
              sessionReady={!!session || !!sessionError}
              unavailable={!!readError}
              draft={draft}
              onDraft={setDraft}
              pending={pending}
              navigate={navigate}
              onStart={(input) => write('/api/works', input, 'create')}
            />
          )}
        </div>
      </main>
    </div>
  );
}

function detailUrl(id: string, runId: string | null) {
  const base = `/api/works/${encodeURIComponent(id)}`;
  return runId ? `${base}?runId=${encodeURIComponent(runId)}` : base;
}

const engineeringSelection = new URLSearchParams(location.hash.slice(1));
if (engineeringSelection.has('task') || engineeringSelection.has('run')) {
  location.replace('/?view=code' + location.hash);
} else {
  createRoot(document.getElementById('root')!).render(<App />);
}
