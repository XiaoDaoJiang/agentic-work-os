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
import { Archive, Composer, Icon, Sidebar, WorkView, workHref, workTitle } from './studio-view';
import './studio.css';

interface Session {
  session_token: string;
  real_execution: boolean;
  accept: boolean;
  accepted_delivery: boolean;
}

let sessionRequest: Promise<Session> | null = null;
function openSession() {
  return (sessionRequest ??= json<Session>('/api/session').catch((error) => {
    sessionRequest = null;
    throw error;
  }));
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, cache: 'no-store' });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    if (error?.code === 'LOCAL_SESSION_REQUIRED' || response.status === 403) sessionRequest = null;
    if (error?.code === 'LOCAL_SESSION_REQUIRED') throw new Error('工作台已重启。请重新尝试刚才的操作。');
    if (error?.code === 'RESOURCE_HELD') throw new Error('上一项工作还没有确认停止，暂时不能开始新工作。');
    if (error?.code === 'CAPABILITY_DISABLED') throw new Error('本机 Codex 暂时不可用，请核对本机配置。');
    throw new Error(typeof error?.message === 'string' ? error.message : '暂时无法完成请求，请重试。');
  }
  return response.json();
}

function message(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : '无法连接本地服务，请检查服务是否正在运行。';
}

const actionMessages: Partial<Record<WorkAction, string>> = {
  cancel: '已请求停止，正在等待本次工作结束。',
  cleanup: '已移走本地副本，原有成果和记录仍可查看。',
  download: '文件已交给浏览器下载。',
};

function readRoute() {
  const search = new URLSearchParams(window.location.search);
  return { workId: search.get('work'), runId: search.get('runId'), archive: search.get('archive') === '1' };
}

function App() {
  const [route, setRoute] = useState(readRoute);
  const [draft, setDraft] = useState<Pick<WorkInput, 'instruction' | 'exampleId'>>({ instruction: '' });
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
  const inFlight = useRef(false);
  const retryIds = useRef(new Map<string, string>());
  const main = useRef<HTMLElement>(null);
  const actionFocus = useRef<Element | null>(null);
  const focusPage = useRef(false);
  const { workId, runId, archive } = route;
  const current =
    detail?.work.id === workId && detail.current.id === (runId ?? detail.work.latestRunId)
      ? detail
      : undefined;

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
  }, [workId, runId, archive, refresh]);

  async function write(
    path: string,
    data: Omit<WorkInput, 'requestId'> | Omit<WorkChange, 'requestId'>,
    action: WorkAction | 'create',
    choice?: DownloadChoice,
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    actionFocus.current = document.activeElement;
    setPending(action);
    setActionError('');
    setFeedback('');
    const destination = window.location.search;
    const key = JSON.stringify([path, data]);
    const requestId = retryIds.current.get(key) ?? crypto.randomUUID();
    retryIds.current.set(key, requestId);
    try {
      const value = await openSession();
      setSession(value);
      setSessionError('');
      const options = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-WorkOS-Session': value.session_token },
        body: JSON.stringify({ ...data, requestId }),
      };
      const next = choice
        ? await json<WorkResult>(path, options).then((result) => saveResult(result, choice))
        : await json<WorkDetail>(path, options);
      retryIds.current.delete(key);
      if (action === 'create')
        setDraft((old) => (old.instruction.trim() === data.instruction ? { instruction: '' } : old));
      if (window.location.search === destination) {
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
      if (window.location.search === destination) setActionError(message(error));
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

  function onAction(action: WorkAction, instruction?: string, choice?: DownloadChoice) {
    if (!current?.actions.includes(action)) return;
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
              <p>{dataError || actionError}</p>
              {dataError && (
                <button type="button" className="plain-link" onClick={retryRead}>
                  重新读取
                </button>
              )}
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
                refreshError={Boolean(detailError || readError)}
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
