import {
  type Session,
  RequestError,
  resetSession,
  hasSession,
  openSession,
  json,
  post,
} from './studio-request';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type {
  Handoff,
  TextSource,
  TextSubmission,
  TextVersion,
  WorkAction,
  WorkChange,
  WorkDetail,
  WorkInput,
  WorkList,
  WorkResult,
  WorkReply,
  WorkTrace,
} from '../../server/src/work-contract';
import { isTextSource } from '../../server/src/work-contract';
import { saveResult } from './studio-content';
import {
  forgetUnused,
  materialPayload,
  missingMaterials,
  reuseFile,
  validMaterials,
  type Material,
} from './studio-materials';
import type { DownloadChoice } from './studio-content';
import {
  Archive,
  Composer,
  Icon,
  Sidebar,
  WorkView,
  sampleFor,
  workTitle,
  type Draft,
  type RevisionOptions,
} from './studio-view';
import { workHref } from './work-location';
import { useProjects } from './main';
import { ConversationWorkspace } from './conversations';
import { projectRecords } from './studio-grouping';
import type { CodeTask, TaskInput } from '../../server/src/contracts';
import { pollVisible } from './poll-visible';
import { Organize, useOrganization, useOrganizationDrafts } from './studio-organization';
import {
  practiceConflict,
  selectedPractice,
  validPracticeDrafts,
  type PracticeTools,
  type PracticeDrafts,
} from './studio-practices';
import './studio.css';
import { PrototypeHome } from './prototype-home';
declare const __AWOS_PROTOTYPE__: boolean;

type WriteData = Omit<WorkInput, 'requestId'> | Omit<WorkChange, 'requestId'>;

interface Submission {
  scope: string;
  requestId: string;
  data: WriteData;
  files?: Material[];
  dismissed?: boolean;
}

function recoveryTarget(data: WriteData, detail?: WorkDetail) {
  if ('mode' in data) {
    const label = data.exampleId ? '新工作（示例）' : '新工作';
    return { label, mode: data.mode, message: '', canRetry: true };
  }
  if (!detail) return;
  const { history, current, work } = detail;
  const index = history.findIndex((attempt) => attempt.id === data.runId);
  const source = data.sourceRunId ? history.findIndex((item) => item.id === data.sourceRunId) : index;
  const label = source < 0 ? '修改' : `基于第 ${source + 1} 次修改`;
  const target = { label, mode: work.mode };
  if (data.runId === current.id) {
    const canRetry = detail.actions.includes('revise') && data.packageHash === detail.packageHash;
    return { ...target, canRetry, message: canRetry ? '' : '当前无法重试，请核对工作状态。' };
  }
  if (
    index >= 0 &&
    history[index + 1]?.id === current.id &&
    current.instruction === data.instruction &&
    (!data.sourceRunId || data.sourceRunId === current.parentRunId) &&
    (data.requirements === undefined || data.requirements.trim() === (current.requirements ?? '')) &&
    data.once === current.once &&
    data.practiceId === current.practice?.id
  ) {
    return {
      ...target,
      canRetry: true,
      checkOnly: true,
      message: `第 ${index + 2} 次的要求相同。核对原提交不会再生成一版。`,
    };
  }
  return { ...target, canRetry: false, message: '已有新版，旧要求无法重试。' };
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function draftShape(value: unknown): value is Draft {
  return (
    object(value) &&
    typeof value.instruction === 'string' &&
    (value.textSource === undefined || (isTextSource(value.textSource) && value.project === undefined)) &&
    (value.joinProject === undefined || value.joinProject === true) &&
    (value.directories === undefined ||
      (Array.isArray(value.directories) && value.directories.every((p) => typeof p === 'string'))) &&
    (value.project === undefined ||
      (object(value.project) &&
        Array.isArray(value.directories) &&
        value.directories.length === 1 &&
        (value.project.location === 'local' || value.project.location === 'worktree') &&
        (value.project.requestId === undefined || typeof value.project.requestId === 'string'))) &&
    (value.editedId === undefined || typeof value.editedId === 'string') &&
    (value.exampleId === undefined || typeof value.exampleId === 'string') &&
    (value.previous === undefined || typeof value.previous === 'string')
  );
}

function revisionShape(value: unknown): value is Record<string, string> {
  return object(value) && Object.values(value).every((text) => typeof text === 'string');
}

function materialShape(value: unknown): value is Record<string, Material[]> {
  return object(value) && Object.values(value).every(validMaterials);
}

function optionsShape(value: unknown): value is Record<string, RevisionOptions> {
  return (
    object(value) &&
    Object.values(value).every(
      (options) =>
        object(options) &&
        Object.entries(options).every(([key, v]) =>
          key === 'once'
            ? v === true
            : (key === 'requirements' || key === 'sourceRunId') && typeof v === 'string',
        ),
    )
  );
}

function submissionShape(value: unknown): value is Record<string, Submission> {
  return (
    object(value) &&
    Object.entries(value).every(([id, submission]) => {
      if (!object(submission) || submission.requestId !== id || typeof submission.scope !== 'string')
        return false;
      if (submission.files !== undefined && !validMaterials(submission.files)) return false;
      const { data, scope, dismissed } = submission;
      if (dismissed !== undefined && typeof dismissed !== 'boolean') return false;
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
  const [storageError, setStorageError] = useState(false);
  const [value, setValue] = useState<T>(() => {
    try {
      const stored: unknown = history.state?.[key] ?? JSON.parse(sessionStorage.getItem(key) ?? 'null');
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
        setStorageError(false);
        if (history.state?.[key]) history.replaceState({ ...history.state, [key]: undefined }, '');
      } catch {
        setStorageError(true);
        if (name === 'materials') history.replaceState({ ...history.state, [key]: next }, '');
      }
      setValue(next);
    },
    storageError,
  ] as const;
}

const knownRejection = new Set([
  'TEXT_SOURCE_UNAVAILABLE',
  'PRACTICE_UNAVAILABLE',
  'PRACTICE_PROJECT_MISMATCH',
  'INVALID_INPUT',
  'IDEMPOTENCY_CONFLICT',
  'NOT_FOUND',
  'STALE_WORK_ATTEMPT',
  'PACKAGE_MISMATCH',
  'WORK_ACTION_UNAVAILABLE',
]);

async function loadHandoff(detail: WorkDetail, include: boolean, signal: AbortSignal) {
  const { work, current, packageHash } = detail;
  const path = '/api/works/' + encodeURIComponent(work.id) + '/handoff';
  const pack = include
    ? await post<Handoff>(path, { runId: current.id, packageHash, requestId: crypto.randomUUID() }, signal)
    : await json<Handoff>(path + '?runId=' + encodeURIComponent(current.id), { signal });
  if (
    pack.snapshot.workId !== work.id ||
    pack.snapshot.attemptId !== current.id ||
    pack.snapshot.state !== current.state
  )
    throw new Error('工作版本已变化，请刷新页面后再试。');
  return pack;
}

function message(error: unknown) {
  if (error instanceof DOMException && error.name === 'TimeoutError') return '本地服务响应超时，请稍后再试。';
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : '无法连接本地服务，请检查服务是否正在运行。';
}

const actionMessages: Partial<Record<WorkAction, string>> = {
  cleanup: '已移走本地副本，原有成果和记录仍可查看。',
  download: '文件已交给浏览器下载。',
};

const packageChecks: Partial<Record<WorkAction | 'create', number>> = { accept: 1, download: 1, cleanup: 2 };
const packageCheckWaitMs = 150_000;

function sourceVersion(workId: string, attemptId: string, signal?: AbortSignal) {
  return json<TextVersion>(
    `/api/works/${encodeURIComponent(workId)}/source?runId=${encodeURIComponent(attemptId)}`,
    {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
    },
  );
}

function sameSource(a?: TextSource, b?: TextSource) {
  return (
    a?.workId === b?.workId &&
    a?.attemptId === b?.attemptId &&
    a?.project === b?.project &&
    a?.sha256 === b?.sha256 &&
    a?.packageHash === b?.packageHash
  );
}

async function currentSource(source: TextSource) {
  const current = await sourceVersion(source.workId, source.attemptId);
  if (!sameSource(source, current)) throw new Error('原稿或所属项目已变化，请重新选用。');
  return current;
}

type CheckedSubmission = Exclude<TextSubmission, { status: 'absent' }>;

async function checkSubmission(
  id: string,
  selected: TextSource,
  signal: AbortSignal,
): Promise<CheckedSubmission> {
  const result = await json<TextSubmission>('/api/work-submissions/' + encodeURIComponent(id), { signal });
  const matches = (source: TextVersion) =>
    sameSource(selected, source) && Number.isSafeInteger(source.version) && source.version > 0;
  if (result.status === 'absent') {
    try {
      const source = await sourceVersion(selected.workId, selected.attemptId, signal);
      return { status: 'pending', source: matches(source) ? source : undefined };
    } catch (error) {
      if (error instanceof RequestError && error.code === 'TEXT_SOURCE_UNAVAILABLE')
        return { status: 'pending' };
      throw error;
    }
  }
  if (
    (result.status !== 'started' && result.status !== 'pending') ||
    (result.status === 'started' && (!result.workId || !result.attemptId)) ||
    (result.source && !matches(result.source))
  )
    throw new Error('无法核对原提交。');
  return result;
}

async function canOpenSource(source: TextVersion, target: WorkDetail | undefined, signal: AbortSignal) {
  const matches = (value?: TextVersion) => value?.version === source.version && sameSource(source, value);
  if (target) {
    const workId = target.work.id;
    const runId = target.current.id;
    const path = `/api/works/${encodeURIComponent(workId)}/trace?runId=${encodeURIComponent(runId)}`;
    const trace = await json<WorkTrace>(path, { signal });
    if (trace.workId !== workId || trace.attemptId !== runId || !matches(trace.textMaterial?.source))
      return false;
  }
  return matches(await sourceVersion(source.workId, source.attemptId, signal));
}

async function checkDownload(source: TextVersion, summary: string) {
  const bytes = new TextEncoder().encode(summary);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (source.sha256 !== sha256) throw new Error('原稿已变化，请刷新后重试。');
}

const practiceRequest: PracticeTools['request'] = async (workId, command) => {
  const path = '/api/works/' + encodeURIComponent(workId) + '/practices';
  const signal = AbortSignal.timeout(30000);
  return command ? post(path, command, signal) : json(path, { signal });
};

function App() {
  const [practiceDrafts, setPracticeDrafts, unsavedPractice] = useTabState<PracticeDrafts>(
    'practices',
    {},
    validPracticeDrafts,
  );
  const [draft, setDraft, unsavedDraft] = useTabState<Draft>('draft', { instruction: '' }, draftShape);
  const project = draft.project;
  const [verified, setVerified] = useState<TextVersion | null>();
  const [revisions, setRevisions, unsavedRevisions] = useTabState('revisions', {}, revisionShape);
  const [submissions, setSubmissions, unsavedSubmissions] = useTabState('submissions', {}, submissionShape);
  const [checked, setChecked] = useState<Record<string, CheckedSubmission | null>>({});
  const [fileDrafts, setFileDrafts, unsavedFiles] = useTabState('materials', {}, materialShape);
  useEffect(() => {
    forgetUnused([
      ...Object.values(fileDrafts).flat(),
      ...Object.values(submissions).flatMap((item) => item.files ?? []),
    ]);
  }, [fileDrafts, submissions]);
  const [revisionOptions, setRevisionOptions, unsavedOptions] = useTabState(
    'revision-options',
    {},
    optionsShape,
  );
  const [list, setList] = useState<WorkList>();
  const organization = useOrganization(list?.works.length ?? 0, json);
  const organizationDraft = useOrganizationDrafts();
  const [detail, setDetail] = useState<WorkDetail>();
  const [awaitingRead, setAwaitingRead] = useState(false);
  const [session, setSession] = useState<Session>();
  const [readError, setReadError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [sessionError, setSessionError] = useState('');
  const [actionError, setActionError] = useState<string | { revisionFrom: string }>('');
  const [feedback, setFeedback] = useState('');
  const [pending, setPending] = useState<string>();
  const [stop, setStop] = useState<{ workId: string; runId: string; error?: string }>();
  const [refresh, setRefresh] = useState(0);
  const [sessionRefresh, setSessionRefresh] = useState(0);
  const reading = useRef(0);
  const navigation = useRef(0);
  const inFlight = useRef(false);
  const retryIds = useRef(new Map<string, string>());
  const main = useRef<HTMLElement>(null);
  const actionFocus = useRef<Element | null>(null);
  const focusPage = useRef(false);
  const projects = useProjects(() => {
    focusPage.current = true;
    setVerified(undefined);
    setChecked({});
    navigation.current++;
    reading.current++;
    setActionError('');
    setFeedback('');
    setDetailError('');
  }, sessionRefresh);
  const { route, visit: navigate } = projects.navigation;
  const { workId, runId, archive, selection } = route;
  const inProject = !!(selection.taskId || selection.runId);
  const records = projectRecords(projects.tasks, projects.runs);
  const submissionKey = workId ? `revise:${workId}` : 'create';
  const scopedSubmissions = Object.values(submissions).filter((entry) => entry.scope === submissionKey);
  const current =
    detail?.work.id === workId && detail.current.id === (runId ?? detail.work.latestRunId)
      ? detail
      : undefined;
  const materialKey = current?.current.id ?? 'create';
  const materials = {
    files: fileDrafts[materialKey] ?? [],
    select: (files: Material[]) => {
      const next = { ...fileDrafts };
      if (files.length) next[materialKey] = files;
      else delete next[materialKey];
      setFileDrafts(next);
      if (
        materialKey === 'create' &&
        project?.requestId &&
        JSON.stringify(files) !== JSON.stringify(fileDrafts.create)
      )
        setDraft({ ...draft, project: { location: project.location } });
    },
  };
  const listed = list?.works.find((work) => work.id === workId);
  const staleDetail = current && listed && listed.latestRunId !== current.work.latestRunId;
  const refreshError = Boolean(awaitingRead || detailError || readError || staleDetail);
  const currentStop =
    current?.current.state === 'running' &&
    stop?.workId === current.work.id &&
    stop.runId === current.current.id
      ? stop
      : undefined;
  const unconfirmed = scopedSubmissions.filter((entry) => !entry.dismissed).reverse();
  const checkSources = !!list && !workId && !archive && !inProject && !pending && !awaitingRead && !readError;
  useEffect(() => {
    if (!checkSources) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
    for (const { data, requestId, dismissed } of Object.values(submissions)) {
      if (dismissed || !('mode' in data) || !data.textSource) continue;
      void checkSubmission(requestId, data.textSource, signal)
        .catch(() => null)
        .then((result) => {
          if (!controller.signal.aborted) setChecked((all) => ({ ...all, [requestId]: result }));
        });
    }
    return () => controller.abort();
  }, [checkSources, route, refresh, submissions]);

  useEffect(() => {
    const source = draft.textSource;
    if (!source || workId || archive || inProject || verified !== undefined) return;
    const controller = new AbortController();
    sourceVersion(source.workId, source.attemptId, controller.signal)
      .then((latest) => {
        if (!controller.signal.aborted) setVerified(sameSource(source, latest) ? latest : null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setVerified(null);
      });
    return () => controller.abort();
  }, [draft.textSource, workId, archive, inProject, verified]);

  async function openSource(source: TextVersion, newTab: boolean, signal: AbortSignal) {
    const destination = navigation.current;
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
    const allowed = await canOpenSource(source, current, timeout).catch(() => false);
    if (signal.aborted || destination !== navigation.current) return;
    if (!allowed) {
      if (current) {
        setDetail((latest) =>
          latest?.current.id === current.current.id && latest.textMaterial
            ? { ...latest, textMaterial: { delivery: latest.textMaterial.delivery } }
            : latest,
        );
      } else setVerified(null);
      return;
    }
    const href = workHref(source.workId, source.attemptId);
    if (newTab) window.open(href, '_blank', 'noopener');
    else navigate(href);
  }

  function refreshData() {
    reading.current++;
    setChecked({});
    setRefresh((value) => value + 1);
  }

  function focusMain() {
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    if (!focusPage.current) return;
    if (inProject) {
      if (!projects.task && !projects.resourcesReady) return;
      if (!main.current?.contains(document.activeElement)) {
        focusMain();
        projects.editButton.current?.focus({ preventScroll: true });
      }
    } else {
      focusMain();
      if (!workId && !archive) document.getElementById('instruction')?.focus({ preventScroll: true });
    }
    focusPage.current = false;
  }, [route, inProject, workId, archive, projects.task, projects.resourcesReady, projects.editButton]);

  const receivedRevision =
    typeof actionError !== 'string' && !!current && current.current.id !== actionError.revisionFrom;
  useEffect(() => {
    if (receivedRevision) {
      focusMain();
      return;
    }
    if (
      !pending &&
      (actionError || feedback) &&
      document.activeElement === document.body &&
      actionFocus.current instanceof HTMLElement
    ) {
      actionFocus.current.focus({ preventScroll: true });
    }
  }, [pending, actionError, feedback, receivedRevision]);

  useEffect(() => {
    if (!feedback) return;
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
    const generation = reading.current;
    let displayed = '';
    return pollVisible(
      async (signal, resumed) => {
        const live = () => !signal.aborted && generation === reading.current;
        const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) };
        const next = await json<WorkList>('/api/works', options);
        if (!live()) return;
        setList(next);
        setReadError('');
        const selected = next.works.find((work) => work.id === workId);
        const version = JSON.stringify([selected, next.busy, next.activeWorkId]);
        if (workId && (resumed || version !== displayed || selected?.state === 'running')) {
          const value = await json<WorkDetail>(detailUrl(workId, runId), options);
          if (!live()) return;
          setDetail(value);
          setDetailError('');
          displayed = version;
        }
        setAwaitingRead(false);
        if (selected?.state === 'running') return 850;
        return workId || next.busy ? 4000 : 8000;
      },
      (error) => {
        if (generation !== reading.current) return 0;
        displayed = '';
        if (workId) setDetailError(message(error));
        else {
          setChecked({});
          setReadError(message(error));
        }
        return 1000;
      },
      () => {
        setChecked({});
        setAwaitingRead(true);
      },
    ).stop;
  }, [route, refresh]);

  async function createProject(data: TaskInput, mode: 'mock' | 'real' | 'save') {
    if (inFlight.current || !project || draft.textSource) return;
    const requestId = project.requestId ?? crypto.randomUUID();
    setDraft({ ...draft, project: { ...project, requestId } });
    const destination = navigation.current;
    inFlight.current = true;
    setPending('project');
    setActionError('');
    try {
      const files = fileDrafts.create;
      const task = await post<CodeTask>('/api/tasks', {
        ...data,
        request_id: requestId,
        materials: materialPayload(files),
      });
      if (files) materials.select([]);
      setDraft({ instruction: draft.previous ?? '' });
      if (destination !== navigation.current || mode === 'save') {
        projects.savedTask(task);
        if (destination === navigation.current && projects.navigation.navigate(task.id))
          setFeedback('草稿已保存');
      } else {
        await projects.startCreated(task, mode, requestId);
      }
    } catch (error) {
      if (destination === navigation.current)
        setActionError(
          error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
            ? '保存结果尚未确认。请核对工作记录，或按原样重试，不会重复创建。'
            : message(error),
        );
      projects.refresh();
    } finally {
      inFlight.current = false;
      setPending(undefined);
    }
  }

  async function write(
    path: string,
    data: WriteData,
    action: WorkAction | 'create',
    choice?: DownloadChoice | { kind: 'convert'; source: TextSource },
    retry?: Submission & { lookup: boolean },
  ) {
    if (choice?.kind === 'reuse' && (project || draft.directories?.length)) {
      setActionError('新工作里还有未保存的项目修改。请先保存草稿或移除目录，再引用成果。');
      return;
    }
    if (choice?.kind === 'reuse' && !choice.name && draft.textSource) {
      setActionError('新工作已有一份文字材料。请先移除原来的材料，再引用这份。');
      return;
    }
    const stopping =
      action === 'cancel' && workId && 'runId' in data ? { workId, runId: data.runId } : undefined;
    if (inFlight.current || (stopping && currentStop && !currentStop.error)) return;
    const tracked = action === 'create' || action === 'revise';
    const files = retry ? retry.files : tracked ? fileDrafts[materialKey] : undefined;
    const sameMaterials = (other?: Material[]) => JSON.stringify(files) === JSON.stringify(other);
    const previous =
      retry ??
      (tracked
        ? scopedSubmissions.find(
            (entry) => sameMaterials(entry.files) && JSON.stringify(entry.data) === JSON.stringify(data),
          )
        : undefined);
    if (tracked && !previous) {
      const conflict = unconfirmed.find(
        (entry) =>
          entry.data.instruction === data.instruction && (action === 'create' || !!entry.files?.length),
      );
      if (conflict) {
        setFeedback('');
        setActionError(
          '这份要求已按其他方式提交。请核对高亮的提交。若要另行提交，请先点该条的「忽略提示」。',
        );
        document.getElementById(`submission-${conflict.requestId}`)?.closest('li')?.focus();
        return;
      }
    }
    const key = JSON.stringify([path, data]);
    const requestId = (tracked ? previous?.requestId : retryIds.current.get(key)) ?? crypto.randomUUID();
    if (tracked)
      setSubmissions({ ...submissions, [requestId]: { scope: submissionKey, requestId, data, files } });
    else retryIds.current.set(key, requestId);
    if (stopping) setStop(stopping);
    else {
      inFlight.current = true;
      actionFocus.current = document.activeElement;
      setPending(action);
    }
    setActionError('');
    setFeedback('');
    const destination = navigation.current;
    const checks =
      ('mode' in data && data.textSource?.packageHash) || choice?.kind === 'convert'
        ? 1
        : current?.work.mode === 'codex'
          ? (packageChecks[action] ?? 0)
          : 0;
    try {
      if (previous && 'mode' in data && data.textSource) {
        const prior = checked[requestId];
        const result = await checkSubmission(requestId, data.textSource, AbortSignal.timeout(20000)).catch(
          () => null,
        );
        if (navigation.current !== destination) return;
        if (
          prior?.status === 'started' &&
          (result?.status !== 'started' ||
            prior.workId !== result.workId ||
            prior.attemptId !== result.attemptId)
        )
          throw new Error('无法核对已开始的工作，请稍后再试。');
        if (result?.status === 'started' && (!result.source || retry?.lookup)) {
          clearSubmission(requestId);
          navigate(workHref(result.workId, result.attemptId));
          return;
        }
        if (result?.status === 'pending' && !result.source && sameSource(data.textSource, draft.textSource)) {
          setVerified((latest) => (latest === verified ? null : latest));
          return;
        }
        if (!result?.source) throw new Error('无法核对原提交或原稿，请稍后再试。');
      }
      if (previous) resetSession();
      const value = await openSession();
      setSession(value);
      setSessionError('');
      const options = {
        method: 'POST',
        signal: AbortSignal.timeout(30_000 + checks * packageCheckWaitMs),
        headers: { 'Content-Type': 'application/json', 'X-WorkOS-Session': value.session_token },
        body: JSON.stringify({ ...data, requestId, materials: materialPayload(files) }),
      };
      let next: WorkDetail | undefined;
      if (choice) {
        if (choice.kind === 'convert') await currentSource(choice.source);
        const result = await json<WorkResult>(path, options);
        if (choice.kind === 'convert') {
          const latest = await currentSource(choice.source);
          await checkDownload(latest, result.summary);
          if (destination !== navigation.current) return;
          setDraft({
            ...draft,
            textSource: undefined,
            joinProject: undefined,
            exampleId: undefined,
            editedId: undefined,
            instruction: [draft.instruction, result.summary].filter(Boolean).join('\n\n'),
          });
          document.getElementById('instruction')?.focus();
        } else if (choice.kind === 'reuse') {
          if (navigation.current !== destination || !current) return;
          const file = result.outputs.find((item) => item.name === choice.name);
          if (choice.name && !file) throw new Error('无法读取选中的文件，请刷新后重试。');
          let selected: TextVersion | undefined;
          if (file) {
            const existing = fileDrafts.create ?? [];
            const added = await reuseFile(existing, file);
            if (navigation.current !== destination) return;
            const version = current.history.findIndex((item) => item.id === current.current.id) + 1;
            const label = `【引用「${current.work.title}」第 ${version} 次 · ${added.name}】`;
            const instruction = [draft.instruction, label].filter(Boolean).join('\n\n');
            setFileDrafts({ ...fileDrafts, create: [...existing, added] });
            setDraft({ ...draft, instruction, exampleId: undefined, editedId: undefined });
          } else {
            const chosen = practiceDrafts.create;
            const practice = chosen && selectedPractice(await practiceRequest(chosen.sourceWorkId), chosen);
            if (chosen && !practice?.project)
              throw new Error('新工作中的做法已不可用。请先移除做法，再引用材料。');
            selected = await sourceVersion(current.work.id, current.current.id);
            await checkDownload(selected, result.summary);
            if (navigation.current !== destination) return;
            if (
              selected.workId !== current.work.id ||
              selected.attemptId !== current.current.id ||
              current.result?.summary !== result.summary ||
              selected.packageHash !== (current.packageHash ?? undefined)
            )
              throw new Error('原稿已变化，请刷新后重试。');
            if (practiceConflict(practice, selected))
              throw new Error('这份文字材料与已选做法的项目不同。请先移除做法或选用同一项目的材料。');
            const { version: _version, ...textSource } = selected;
            setDraft({ ...draft, textSource, joinProject: undefined });
          }
          navigate('/');
          setVerified(selected);
          setFeedback('已加入新工作草稿，请核对内容后再开始。');
        } else await saveResult(result, choice);
      } else next = await json<WorkDetail>(path, options);
      if (tracked) clearSubmission(requestId);
      else retryIds.current.delete(key);
      const matchesDraft =
        (!('runId' in data) || materialKey === data.runId) &&
        sameMaterials(fileDrafts[materialKey]) &&
        practiceDrafts[materialKey]?.id === data.practiceId;
      if (
        matchesDraft &&
        'mode' in data &&
        !project &&
        sameSource(data.textSource, draft.textSource) &&
        (!data.textSource?.project || draft.joinProject) &&
        JSON.stringify(draft.directories?.map((d) => d.trim()).filter(Boolean) ?? []) ===
          JSON.stringify(data.directories ?? []) &&
        draft.instruction.trim() === data.instruction &&
        ((data.mode === 'codex' && !retry) || data.exampleId === sampleFor(draft, list).selectedExample)
      ) {
        if (files) materials.select([]);
        if (data.practiceId) practice.choose();
        setDraft({ instruction: draft.previous ?? '' });
      }
      if (
        matchesDraft &&
        action === 'revise' &&
        'runId' in data &&
        revisions[data.runId]?.trim() === data.instruction &&
        revisionOptions[data.runId]?.sourceRunId === data.sourceRunId &&
        revisionOptions[data.runId]?.requirements === data.requirements &&
        revisionOptions[data.runId]?.once === data.once
      ) {
        if (files) materials.select([]);
        if (data.practiceId) practice.choose();
        saveRevision(data.runId, '');
        const next = { ...revisionOptions };
        delete next[data.runId];
        setRevisionOptions(next);
      }
      // A stop receipt may predate the latest poll, even on the same work URL.
      // Only the detail reader can confirm the outcome of a stop.
      if (!stopping && navigation.current === destination) {
        if (next) {
          if (action === 'create' || action === 'revise') navigate(workHref(next.work.id));
          else focusMain();
          setDetail(next);
        }
        if (choice?.kind === 'copy')
          setFeedback(current?.result?.outputs.length ? '已复制总结。' : '已复制正文。');
        else if (choice?.kind === 'convert') setFeedback('已将原文加入工作要求，并解除引用。');
        else if (action !== 'create' && choice?.kind !== 'reuse') setFeedback(actionMessages[action] ?? '');
      }
      refreshData();
    } catch (error) {
      if (tracked && error instanceof RequestError && knownRejection.has(error.code ?? ''))
        clearSubmission(requestId);
      if (stopping) {
        const changed =
          error instanceof RequestError &&
          (error.code === 'WORK_ACTION_UNAVAILABLE' || error.code === 'STALE_WORK_ATTEMPT');
        setStop((latest) => {
          if (latest !== stopping) return latest;
          if (changed) return undefined;
          const reason = error instanceof TypeError ? '' : message(error);
          return { ...stopping, error: '停止请求未确认。' + reason };
        });
      } else if (navigation.current === destination) {
        const unavailable =
          error instanceof RequestError &&
          (error.code === 'TEXT_SOURCE_UNAVAILABLE' || error.code === 'PACKAGE_MISMATCH');
        const source =
          choice?.kind === 'convert' ? choice.source : unavailable && 'mode' in data && data.textSource;
        const lost =
          error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError');
        if (source && sameSource(source, draft.textSource))
          setVerified((latest) => (latest === verified ? null : latest));
        else if (lost && action === 'revise' && 'runId' in data) setActionError({ revisionFrom: data.runId });
        else
          setActionError(
            lost && checks > 0 ? '操作结果尚未确认。请重新读取这版工作后再试。' : message(error),
          );
      }
      if (!hasSession()) {
        setSession(undefined);
        setSessionRefresh((value) => value + 1);
      }
      refreshData();
    } finally {
      if (!stopping) {
        setPending(undefined);
        inFlight.current = false;
      }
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

  function retrySubmission(entry: Submission, lookup: boolean) {
    const path = workId ? `/api/works/${encodeURIComponent(workId)}/revise` : '/api/works';
    return write(path, entry.data, workId ? 'revise' : 'create', undefined, { ...entry, lookup });
  }

  function dismissSubmission(entry: Submission) {
    setSubmissions({ ...submissions, [entry.requestId]: { ...entry, dismissed: true } });
    setActionError('');
    setFeedback('已忽略提示，工作记录和草稿保留。');
    main.current?.focus({ preventScroll: true });
  }

  async function respond(reply: WorkReply) {
    if (!current || reply.runId !== current.current.id || refreshError) throw new Error('当前工作已变化');
    const snapshot = navigation.current;
    const session = await openSession();
    if (snapshot !== navigation.current) throw new Error('当前工作已变化');
    await json('/api/works/' + encodeURIComponent(current.work.id) + '/respond', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', 'X-WorkOS-Session': session.session_token },
      body: JSON.stringify(reply),
    });
    if (snapshot === navigation.current) refreshData();
  }

  function onAction(action: WorkAction, instruction?: string, choice?: DownloadChoice) {
    if (refreshError || !current?.actions.includes(action)) return;
    const data: Omit<WorkChange, 'requestId'> = {
      runId: current.current.id,
      packageHash: current.packageHash,
      ...(instruction === undefined ? {} : { instruction }),
      ...(action === 'revise' ? revisionOptions[current.current.id] : {}),
      ...(action === 'revise' && practice.selected ? { practiceId: practice.selected.id } : {}),
    };
    return write(`/api/works/${encodeURIComponent(current.work.id)}/${action}`, data, action, choice);
  }

  function retryRead() {
    if (sessionError || !session) setSessionRefresh((value) => value + 1);
    refreshData();
  }

  const practice: PracticeTools = {
    selected: practiceDrafts[materialKey],
    choose(value) {
      const next = { ...practiceDrafts };
      if (value) next[materialKey] = { id: value.id, sourceWorkId: value.sourceWorkId, mode: value.mode };
      else delete next[materialKey];
      setPracticeDrafts(next);
    },
    begin(value) {
      if (practiceConflict(value, draft.textSource)) {
        setActionError('这条做法与已选文字材料的项目不同。请先移除材料或选用同一项目的做法。');
        return;
      }
      if (project) {
        setActionError('新工作里还有未保存的项目修改。请先保存草稿或移除目录，再选用做法。');
        return;
      }
      const { id, sourceWorkId, mode } = value;
      setPracticeDrafts({ ...practiceDrafts, create: { id, sourceWorkId, mode } });
      navigate('/');
      setFeedback('已带入做法，请核对项目和要求后再开始。');
    },
    request: practiceRequest,
    refresh: refreshData,
  };
  const available = !!session?.real_execution && !!session.accept && !!session.accepted_delivery;
  const dataError = detailError || readError || sessionError;
  const showRecovery = workId
    ? current && current.current.id === current.work.latestRunId && !refreshError
    : !archive && !awaitingRead;
  const recovery = showRecovery && !pending && unconfirmed.length > 0 && (
    <section className="recovery" aria-label="未确认的提交">
      <h2 aria-live="polite">{unconfirmed.length} 份提交待核对</h2>
      <p>
        {workId ? '核对或重试都会沿用原要求。' : '重试时，已开始会找回，未开始将按原要求开始。'}
        忽略提示不会取消工作。
      </p>
      <ul>
        {unconfirmed.map((entry) => {
          const target = recoveryTarget(entry.data, current);
          if (!target) return null;
          const disabled = target.mode === 'codex' && !available;
          const missing = missingMaterials(entry.files);
          const selected = 'mode' in entry.data && entry.data.textSource;
          const check = checked[entry.requestId];
          const source = check?.source;
          const origin = source && list?.works.find((work) => work.id === source.workId);
          const lookup = check?.status === 'started' && (!origin || disabled || !!missing);
          const description = `submission-${entry.requestId}`;
          return (
            <li key={entry.requestId} tabIndex={-1}>
              <div id={description}>
                <strong>
                  {target.label} · {target.mode === 'demo' ? '演示' : '本机 Codex'}
                  {check && (check.status === 'started' ? ' · 已开始' : ' · 未开始')}
                </strong>
                <p>{entry.data.instruction}</p>
                {selected &&
                  (origin && source ? (
                    <>
                      <p>
                        原稿 · {source.project || '未归入项目'} · {origin.title}
                        {origin.distinction && ' · ' + origin.distinction} · 第 {source.version} 次成果
                      </p>
                      <span>
                        {!draft.textSource
                          ? '当前草稿未选文字材料'
                          : sameSource(selected, draft.textSource)
                            ? '与当前草稿是同一份文字材料'
                            : '与当前草稿的文字材料不同'}
                        。重试时沿用原提交的材料。
                      </span>
                    </>
                  ) : (
                    <p>
                      {check === undefined && !readError
                        ? '正在核对原提交…'
                        : lookup
                          ? '暂时无法查看原稿。核对只会打开原工作。'
                          : '暂时无法查看原稿，不能重试。'}
                    </p>
                  ))}
                {'directories' in entry.data &&
                  entry.data.directories?.map((d) => <p key={d}>工作目录 · {d}</p>)}
                {entry.files?.length && <p>材料 · {entry.files.map((file) => file.name).join('、')}</p>}
                {missing && <span>请重新选择同一份材料后重试。</span>}
                {'runId' in entry.data && entry.data.requirements !== undefined && (
                  <p>沿用的要求：{entry.data.requirements || '已清空'}</p>
                )}
                {'runId' in entry.data && entry.data.once && <span>这条修改只用于本次</span>}
                {target.message && <span>{target.message}</span>}
                {disabled && <span>本机 Codex 暂不可用。</span>}
              </div>
              <div className="recovery-actions">
                {target.canRetry && (!selected || origin || lookup) && (
                  <button
                    type="button"
                    className="plain-link"
                    disabled={!lookup && (disabled || missing)}
                    aria-describedby={description}
                    onClick={() => retrySubmission(entry, lookup)}
                  >
                    {lookup || 'checkOnly' in target
                      ? '核对原提交'
                      : unconfirmed.length === 1
                        ? '重试上次提交'
                        : '重试这份提交'}
                  </button>
                )}
                <button
                  type="button"
                  className="plain-link"
                  aria-describedby={description}
                  onClick={() => dismissSubmission(entry)}
                >
                  忽略提示
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
  const operationError = currentStop?.error
    ? currentStop.error + (refreshError ? '' : '可再次选择「停止工作」。')
    : typeof actionError === 'string'
      ? actionError
      : receivedRevision
        ? ''
        : '没有收到这次修改的提交结果。请核对后重试。';
  if (__AWOS_PROTOTYPE__) return <PrototypeHome projects={[...organization.index.values()].map(entry => entry.project)} />;
  return (
    <div className="studio-shell">
      <a
        className="skip-link"
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          focusMain();
        }}
      >
        跳到主要内容
      </a>
      <Sidebar
        projects={records}
        list={list}
        route={route}
        navigate={navigate}
        organization={organization}
        openFolder={
          project || draft.textSource || pending || projects.busy
            ? undefined
            : (path) => {
                if (!navigate('/')) return;
                setDraft({ ...draft, directories: [path], project: undefined });
              }
        }
      />
      <main className="studio-main" id="main" tabIndex={-1} ref={main}>
        <header className="topbar">
          <div className="breadcrumb">
            {inProject ? (
              <>
                <Icon name="work" />
                <span>工作记录</span>
                {projects.task && (
                  <>
                    <Icon name="chevron" />
                    <span>{workTitle(projects.task.goal)}</span>
                  </>
                )}
              </>
            ) : workId ? (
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
                <span>{route.conversation ? '对话' : '新工作'}</span>
              </>
            )}
          </div>
          <div className="connection">
            <i className={dataError ? 'offline' : list ? 'online' : ''} />
            <span>{dataError ? '读取异常' : list ? '本地工作台' : '正在连接'}</span>
          </div>
        </header>
        <div className={inProject ? 'page page-project' : workId ? 'page page-work' : 'page'}>
          {(operationError || dataError) && (
            <div className="notice notice-error" role="alert">
              <Icon name="info" />
              <p>{[...new Set([operationError, dataError])].filter(Boolean).join(' ')}</p>
              {dataError && (
                <button type="button" className="plain-link" onClick={retryRead}>
                  重新读取
                </button>
              )}
            </div>
          )}
          {(unsavedOptions ||
            unsavedFiles ||
            unsavedSubmissions ||
            unsavedDraft ||
            unsavedRevisions ||
            unsavedPractice) && (
            <p role="status" className="notice notice-error">
              此标签页无法保存草稿或提交记录。请先保留原稿，刷新后核对工作记录并重新选择材料。
            </p>
          )}
          {workId && recovery}
          <div className="action-feedback" role="status">
            {!dataError && feedback}
          </div>
          {!workId && !archive && projects.alerts}
          {route.conversation ? (
            <ConversationWorkspace
              id={route.conversation}
              navigate={navigate}
              projects={[...organization.index.values()].map((entry) => entry.project)}
            />
          ) : inProject ? (
            projects.detail
          ) : workId ? (
            current ? (
              <WorkView
                practice={practice}
                key={current.current.id}
                organize={
                  <Organize
                    {...organizationDraft(current.work.id)}
                    work={current.work}
                    works={list?.works ?? []}
                    index={organization.index}
                    read={json}
                    write={post}
                    refresh={() => {
                      organization.refresh();
                      if (current.textMaterial) refreshData();
                    }}
                    frozen={refreshError || !!pending || current.current.id !== current.work.latestRunId}
                    navigate={navigate}
                  />
                }
                detail={current}
                openSource={openSource}
                list={list}
                loadHandoff={loadHandoff}
                navigate={navigate}
                pending={currentStop && !currentStop.error ? 'cancel' : pending}
                materials={materials}
                onAction={onAction}
                onRespond={respond}
                revision={revisions[current.current.id] ?? ''}
                options={revisionOptions[current.current.id] ?? {}}
                onOptions={(changes) =>
                  setRevisionOptions({ ...revisionOptions, [current.current.id]: changes })
                }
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
              practice={practice}
              list={list}
              onProject={createProject}
              projectReady={
                projects.resourcesReady &&
                !projects.busy &&
                !projects.activity?.lock &&
                !projects.runs.some((r) => r.state === 'running')
              }
              projectEnabled={
                !!session &&
                projects.capabilities.real_execution &&
                !!project?.location &&
                !!projects.capabilities.workspace_modes?.includes(project.location)
              }
              available={available}
              executionReady={!!session?.real_execution}
              onRecheck={() => {
                resetSession();
                setSession(undefined);
                setSessionError('');
                setSessionRefresh((value) => value + 1);
              }}
              sessionReady={!!session || !!sessionError}
              unavailable={awaitingRead || !!readError}
              draft={draft}
              openSource={openSource}
              verified={verified && !sameSource(draft.textSource, verified) ? null : verified}
              recheckSource={() => setVerified(undefined)}
              convertText={(source) =>
                write(
                  `/api/works/${encodeURIComponent(source.workId)}/download`,
                  { runId: source.attemptId, packageHash: source.packageHash ?? null },
                  'download',
                  { kind: 'convert', source },
                )
              }
              recovery={recovery}
              materials={materials}
              onDraft={setDraft}
              pending={pending}
              navigate={navigate}
              onStart={(input) =>
                write(
                  '/api/works',
                  practice.selected ? { ...input, practiceId: practice.selected.id } : input,
                  'create',
                )
              }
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

createRoot(document.getElementById('root')!).render(<App />);
