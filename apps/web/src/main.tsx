import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
// Pure shared contract only; no server/runtime module is bundled into the browser.
import { ApiError, agentTimeoutMs, type CodeTask as Task, type TaskInput, type CodeRun as Run, type RunLog, type Scenario, type RunEvidence, type ReviewContext } from '../../server/src/contracts';
import {useWorkbenchNavigation, type Selection} from './workbench-navigation';
import { readRoute, returnToWork } from './work-location';
import {canReadPackageRecord, Captures, FailureEvidence, hasHumanReview, initialView, OutputFrames, PackageIdentity, phaseLabels, StageInspection, UnreviewedPackage, VerificationOutput, VerificationSummary, views, type EvidenceView} from './run-evidence';
import { Appearance, Brand } from './appearance';
import { DiffViewer } from './diff-viewer';
import { pollVisible } from './poll-visible';
import './style.css';

const previousWork = returnToWork(readRoute());
let sessionToken = '';
type Capabilities = { real_execution: boolean; accept: boolean; codex_profile: { reason: string } };
const checkingCapabilities: Capabilities = {real_execution: false, accept: false, codex_profile: {reason: '正在读取当前能力'}};
let sessionRequest: Promise<Capabilities & { session_token: string }> | null = null;
function readSession() {
  sessionRequest ??= get<Capabilities & { session_token: string }>('/api/session')
    .then(session => { sessionToken = session.session_token; return session; })
    .finally(() => { sessionRequest = null; });
  return sessionRequest;
}
function get<T>(path: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(10000);
  return api<T>(path, 'GET', undefined, signal ? AbortSignal.any([signal, timeout]) : timeout);
}
async function api<T>(path: string, method: 'GET' | 'POST' | 'PATCH', value: unknown, signal?: AbortSignal): Promise<T> {
  if (method !== 'GET' && !sessionToken) await readSession();
  const response = await fetch(path, { method, cache: 'no-store',
    signal,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-WorkOS-Session': sessionToken },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
  const data = await response.json();
  if (!response.ok) {
    if (data.code === 'LOCAL_SESSION_REQUIRED') sessionToken = '';
    throw new ApiError(response.status, data.code, data.message ?? '请求失败', data.fields, data.active_run_id);
  }
  return data as T;
}
const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请刷新并查看持久化状态';
const states: Record<Run['state'], string> = { waiting_review:'待审核', completed:'审核完成', running: '模拟运行中', succeeded: '模拟成功', failed: '模拟失败', cancelled: '模拟取消', interrupted: '模拟中断' };
const stateLabel = (run: Run) => run.execution_mode === 'mock' ? states[run.state] : run.input_snapshot.verification ? ({waiting_review:'等待人工审核',completed:'审核完成',running:'执行与验证中',succeeded:'执行已结束',failed:'运行失败',cancelled:'已确认取消',interrupted:'停止状态未知 · 资源保持锁定'})[run.state] : ({ waiting_review:'等待人工审核',completed:'审核完成', running: 'Codex 执行中', succeeded: 'Agent 已退出 · 尚未验证', failed: '运行失败', cancelled: '已确认取消', interrupted:'停止状态未知 · 资源保持锁定' })[run.state];
const phases = ['prepare', 'agent', 'test', 'review', 'complete'] as const;
type ResourceLock = {run_id:string|null;task_id:string|null;facts:unknown}|null;
type VerificationChoice = {taskId: string; runId: string; revision: number; command: string; timeout: number};
type StartAttempt = {taskId: string; mode: Run['execution_mode']; scenario: Scenario; id: string; verification: VerificationChoice | null};
// RealExecutor checks for an existing Run and reserves preparation before these rejections.
const preparationRejections = new Set([
  'TASK_CHANGED', 'REPOSITORY_UNAVAILABLE', 'REPOSITORY_ROOT_REQUIRED', 'WORKSPACE_DRIFT',
  'SUBMODULE_UNSUPPORTED', 'INPUT_TOO_LARGE', 'FIXTURE_ONLY',
]);
function isStartRejection(error: unknown, request: StartAttempt, retry: boolean): error is ApiError {
  if (!(error instanceof ApiError) || error.status < 400 || error.status >= 500 || error.status === 408) return false;
  if (!retry || preparationRejections.has(error.code)) return true;
  // The client supplies the UUID and verify:true. With a valid saved revision, INVALID_INPUT
  // on this exact payload is the saved command being rejected after the replay lookup.
  const choice = request.verification;
  return error.status === 400 && error.code === 'INVALID_INPUT' && request.mode === 'real' &&
    choice !== null && Number.isSafeInteger(choice.revision) && choice.revision >= 1;
}
type TaskFormProps = {
  task?: Task;
  goalRef: React.Ref<HTMLTextAreaElement>;
  onSaved: (task: Task) => void;
  onDirty: (dirty: boolean) => void;
  onSaving: (saving: boolean) => void;
  onFailure: () => void;
};
function TaskForm({task, goalRef, onSaved, onDirty, onSaving, onFailure}: TaskFormProps) {
  const [goal, setGoal] = useState(task?.goal ?? '');
  const [dod, setDod] = useState(task?.definition_of_done.join('\n') ?? '');
  const [repository, setRepository] = useState(task?.repository_path ?? '');
  const [command, setCommand] = useState(task?.verification_draft.command ?? '');
  const [timeout, setTimeoutValue] = useState(String(task?.verification_draft.timeout_seconds ?? 60));
  const [error, setError] = useState(''); const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const values = JSON.stringify([goal, dod, repository, command, timeout]);
  const baseline = useRef(values);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [fields]);
  useEffect(() => {onDirty(values !== baseline.current);}, [values, onDirty]);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (saving) return; onSaving(true); setError(''); setFields({}); setSaving(true);
    try {
      const input: TaskInput = { goal, definition_of_done: dod.split('\n'), repository_path: repository,
        verification_draft: { command, timeout_seconds: Number(timeout) } };
      const result = await api<Task>(task ? `/api/tasks/${task.id}` : '/api/tasks', task ? 'PATCH' : 'POST', input);
      baseline.current = values; onDirty(false); onSaved(result);
    } catch (err) {
      onFailure();
      setError(message(err));
      if (err instanceof ApiError && err.fields) {
        const errors = {...err.fields};
        if (errors.goal && !goal.trim()) errors.goal = '请填写目标';
        if (errors.definition_of_done && dod.split('\n').some(line => !line.trim())) errors.definition_of_done = '请填写完成标准，每行一条，去掉空行';
        if (errors.repository_path && !repository.trim()) errors.repository_path = '请填写仓库绝对路径';
        if (errors['verification_draft.command'] && !command.trim()) errors['verification_draft.command'] = '请填写检查命令，保存时不会执行';
        setFields(errors);
      }
    }
    finally { setSaving(false); onSaving(false); }
  }
  const fieldError = (key: string) => fields[key] ? <small className="field-error" id={`error-${key}`}>{fields[key]}</small> : null;
  return <form id="task-input" ref={form} onSubmit={submit} noValidate><fieldset disabled={saving}>
    <div className="section-heading"><div><h2>{task ? '任务上下文' : '新建代码任务'}</h2></div><span className="badge muted">{task ? `v${task.revision}` : '草稿'}</span></div>
    <p className="hint">先保存目标和完成标准，再选择演示或本机执行。只有本次勾选验证，才会运行检查命令。请勿填入凭据。</p>
    {error && <div role="alert" className="error">{error}</div>}
    <label htmlFor="goal">目标</label>
    <textarea ref={goalRef} id="goal" value={goal} onChange={e => setGoal(e.target.value)} required maxLength={4000} rows={3} aria-invalid={!!fields.goal} aria-describedby="error-goal" placeholder="这次工作需要解决什么？" />{fieldError('goal')}
    <label htmlFor="dod">完成标准（每行一条）</label>
    <textarea id="dod" value={dod} onChange={e => setDod(e.target.value)} required rows={3} aria-invalid={!!fields.definition_of_done} aria-describedby="error-definition_of_done" placeholder="描述可观察的完成标准" />{fieldError('definition_of_done')}
    <label htmlFor="repository">仓库绝对路径</label>
    <input id="repository" value={repository} onChange={e => setRepository(e.target.value)} required maxLength={2048} aria-invalid={!!fields.repository_path} aria-describedby="error-repository_path" placeholder="C:\Projects\example 或 /path/to/example" />{fieldError('repository_path')}
    <label htmlFor="verification">检查命令（仅保存）</label>
    <textarea id="verification" value={command} onChange={e => setCommand(e.target.value)} required maxLength={8000} rows={2} aria-invalid={!!fields['verification_draft.command']} aria-describedby="error-verification_draft.command" placeholder="例如 npm test；保存草稿不会执行" />{fieldError('verification_draft.command')}
    <label htmlFor="timeout">检查超时（秒）</label>
    <input id="timeout" type="number" min={1} max={3600} value={timeout} onChange={e => setTimeoutValue(e.target.value)} required aria-invalid={!!fields['verification_draft.timeout_seconds']} aria-describedby="error-verification_draft.timeout_seconds" />{fieldError('verification_draft.timeout_seconds')}
    <button className="primary full" disabled={saving} type="submit">{saving ? '保存中…' : task ? '保存修改' : '创建任务'}</button>
    {task && <p className="hint">修改只用于下一次运行，历史记录保留原来的要求。</p>}
  </fieldset></form>;
}
// Keep the last records visible while the first read after a pause is pending.
type ReadStatus = 'pending' | 'current' | {error: string};
const pauseRead = (status: ReadStatus) => status === 'current' ? 'pending' : status;

function useReview(run?: Run) {
  const [context,setContext]=useState<ReviewContext|null>(null);
  const [status, setStatus] = useState<ReadStatus>('pending');
  const id = run && canReadPackageRecord(run) ? run.id : null;
  const state = run?.state;
  const poll = useRef<ReturnType<typeof pollVisible> | null>(null);
  useEffect(() => {
    if (!id) return;
    poll.current = pollVisible(async signal => {
      const next = await get<ReviewContext>(`/api/runs/${id}/review`, signal);
      if (signal.aborted) return;
      setContext(next);
      setStatus('current');
      return 2000;
    }, err => {
      setStatus({error: message(err)});
      return 1000;
    }, () => setStatus(pauseRead));
    return poll.current.stop;
  }, [id, state]);
  return {
    context, stale: typeof status === 'object' || (!!context && status === 'pending'),
    readError: typeof status === 'object' ? status.error : '',
    refresh: () => poll.current?.refresh(),
  };
}
function ReviewPanel({run,evidence,review,view,onChanged,resourcesReady,resourceLock,executing}:{executing:boolean;run:Run;evidence:RunEvidence|null;review:ReturnType<typeof useReview>;view:EvidenceView;onChanged:(run:Run)=>void;resourcesReady:boolean;resourceLock:ResourceLock}) {
  const {context,readError}=review;
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [workspaceCleaned,setWorkspaceCleaned]=useState(false);
  const preview = useRef<HTMLDialogElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const [previewOpen,setPreviewOpen] = useState(false);
  useEffect(()=>{if(previewOpen) preview.current?.showModal();},[previewOpen]);
  const pending=useRef<{decision:'accept'|'reject';request_id:string}|null>(null);
  const currentRead=resourcesReady && !!context && !review.stale && (run.state==='completed')===!!context.decision;
  const can = (action: ReviewContext['actions'][number]) =>
    currentRead && !busy && !executing && (!resourceLock || action === 'reject') && context.actions.includes(action);
  const canDownload = can('download');
  async function decide(decision:'accept'|'reject') {
    if(!context?.package || !can(decision)) return;
    setBusy(true);setError('');
    if(pending.current?.decision!==decision)pending.current={decision,request_id:crypto.randomUUID()};
    try {const result=await api<{run:Run}>(`/api/runs/${run.id}/review`,'POST',{...pending.current,package_id:context.package.id,package_sha256:context.package.sha256,note:''});pending.current=null;onChanged(result.run);}
    catch(err){setError(message(err));}finally{setBusy(false);}
  }
  async function download() {
    if(!canDownload)return;
    setBusy(true);setError('');
    try {if(!sessionToken)await readSession();
      const response=await fetch(`/api/runs/${run.id}/delivery`,{method:'POST',headers:{'Content-Type':'application/json','X-WorkOS-Session':sessionToken},body:'{}'});
      if(!response.ok){const failure=await response.json();if(failure.code==='LOCAL_SESSION_REQUIRED')sessionToken='';throw new Error(failure.message);}
      const href=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=href;link.download=`${context?.package?.id??run.id}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(href),1000);await review.refresh();
    }catch(err){setError(message(err));}finally{setBusy(false);}
  }
  async function cleanupWorkspace() {
    if (!can('cleanup') || workspaceCleaned) return;
    if (!window.confirm('清理这条 Run 的临时工作副本？工作副本会移到同目录的 workspace.recovery，可手动恢复。接受记录和封包将继续保留。')) return;
    setBusy(true);setError('');
    try {
      await api<{cleaned:boolean}>(`/api/runs/${run.id}/cleanup-workspace`,'POST',{});
      setWorkspaceCleaned(true);
    }catch(err){setError(message(err));}finally{setBusy(false);}
  }
  const sealedHealthy=!!context?.package&&context.artifacts.length>0&&context.artifacts.every(item=>item.status==='healthy');
  const result=evidence?.verification;
  return <section className="review-panel" aria-label="交付物审核">
    {view!=='变更' && <h3>交付物审核</h3>}
    {!context&&!readError&&<p role="status">正在读取本次审核与完整性…</p>}
    {readError&&<p data-testid="review-read-status" role="alert" className="error">当前审核与完整性无法确认，保留的记录已过期。暂停接受、拒绝与下载，等待读取恢复。{readError}</p>}
    {context&&view==='变更'&&<>{context.diff!==null?<DiffViewer diff={context.diff} label="最终变更 · 封存 Diff" review/>:<p className="warning">封存变更尚不可读取。</p>}</>}
    {context&&(view==='变更'||view==='交付')&&<PackageIdentity context={context}/>}
    {result&&result.outcome!=='passed'&&<p className="warning">验证未通过。请结合冻结目标与变更自行判断，接受不会把失败的验证改写为通过。</p>}
    {(view==='变更'||view==='验证')&&<VerificationOutput evidence={evidence} sealed readable={context?.diff!=null}/>}
    {(!context?.decision||context.decision.decision==='reject')&&<>{context&&<p className="hint">{context.decision?'本次已拒绝，未产生已接受交付物。':currentRead?'尚无人工决定。':'上次读取时尚无人工决定。'}</p>}<p data-testid="package-integrity" className={currentRead&&sealedHealthy?'notice':'warning'}>{!context&&!readError?'正在读取封存完整性…':!currentRead?'当前封存完整性无法确认，等待读取恢复。':!context?.package||!context.artifacts.length?'尚无完整封存交付物。':sealedHealthy?'当前封存证据完整。':`当前封存证据异常 · ${context.artifacts.filter(item=>item.status!=='healthy').map(item=>`${item.artifact.type} ${item.status==='missing'?'缺失':'损坏'}`).join('、')}`}</p></>}
    {context?.blockers.map(reason=><p className="warning" key={reason}>{reason}</p>)}
    {context&&!context.decision&&!busy&&(
      !currentRead ? <p className="warning">审核或资源状态尚未确认，暂不能接受或拒绝。</p>
      : executing ? <p className="warning">其他工作正在执行，结束后再处理这一版。</p>
      : resourceLock ? <p className="warning">当前资源被锁定，暂停接受交付物。请核对持锁的运行。</p>
      : !can('accept')&&!context.blockers.length && <p className="warning">本次未开放接受权限，请检查当前环境和封存状态。</p>
    )}
    {context?.decision?<div className="review-decision"><strong data-testid="review-decision">{context.decision.decision==='accept'?'已接受交付物':'已拒绝本次结果'}</strong><p className="hint">{new Date(context.decision.decided_at).toLocaleString('zh-CN')} · 历史决定保持不变</p>
      <p data-testid="review-next-step" className={currentRead && (context.decision.decision==='reject' || canDownload) ? 'notice' : 'warning'}>
        下一步 · {!currentRead ? '等待读取恢复，当前审核与资源状态无法确认。'
          : context.decision.decision==='reject' ? '保留拒绝决定，调整任务后显式发起下一次尝试。'
          : executing ? '其他工作正在执行，结束后再下载。'
          : resourceLock ? '先检查当前全局持锁对象，暂停交付物下载。'
          : context.delivery_integrity?.value!=='healthy' ? '当前交付物不可下载，保留接受记录并检查本地封存对象。'
          : busy ? '正在处理交付物，请稍候。'
          : canDownload ? '查看当前完整性，检查并下载交付物。'
          : '当前不可下载。下载权限恢复后可重试，历史接受记录不变。'}
      </p>
      {context.delivery_integrity&&<p data-testid="delivery-integrity" className={!currentRead?'warning':context.delivery_integrity.value==='healthy'?'notice':'error'}>{!currentRead?'当前交付完整性无法确认。上次读取结果 · ':''}{(currentRead?{healthy:'当前封存对象完整',missing:'当前交付物缺失',corrupt:'当前交付物损坏'}:{healthy:'封存对象完整',missing:'交付物缺失',corrupt:'交付物损坏'})[context.delivery_integrity.value]}。接受记录不会因此改写。</p>}
      {context.decision.decision==='accept'&&<div className="review-actions">
        {context.package && <button type="button" ref={previewButton} onClick={()=>setPreviewOpen(true)}>预览交付物</button>}
        <button type="button" className="primary" disabled={!canDownload} onClick={()=>void download()}>{busy?'检查交付物…':'检查并下载交付物'}</button>
        <button type="button" disabled={workspaceCleaned||!can('cleanup')} onClick={()=>void cleanupWorkspace()}>{workspaceCleaned?'工作副本已清理':'清理工作副本'}</button>
        {previewOpen && <dialog className="delivery-preview" ref={preview} aria-label="交付物预览" onClose={()=>{setPreviewOpen(false);previewButton.current?.focus();}}>
          <h3>交付物预览</h3>
          <p>本次审核已接受的封包 · <code>{run.id}</code></p>
          <PackageIdentity context={context}/>
          {!currentRead && <p className="warning">当前完整性无法确认，以下为上次读取的记录。</p>}
          {context.diff === null ? <p className="warning">封存变更尚不可读取。</p> :
            <DiffViewer diff={context.diff} label="已接受的变更"/>}
          <button type="button" onClick={()=>preview.current?.close()}>关闭预览</button>
        </dialog>}
      </div>}
    </div>:<div className="review-actions">
      <button type="button" className="primary" disabled={!can('accept')} onClick={()=>void decide('accept')}>{busy?'检查与提交中…':context?.last_check?.drift==='clear'?'接受交付物':'重新检查并接受'}</button>
      <button type="button" className="danger" disabled={!can('reject')} onClick={()=>void decide('reject')}>拒绝本次结果</button>
    </div>}
    <p className="hint">仅接受这次运行的可重放交付物，不会合并、推送或发布。</p>
    {error&&<p role="alert" className="error">{error}</p>}
    <details><summary>封存身份与上次重放检查</summary><p className="hint">普通刷新只检查封存对象。接受和下载会重新检查当前漂移并重放。</p><pre>{JSON.stringify({package:context?.package,last_check:context?.last_check},null,2)}</pre></details>
  </section>;
}
// Let the previous run's diagnostics finish without applying them to a new
// selection. Reopening that run or entering its terminal state waits for drain.
const pendingDetails = new Set<string>();
function RunDetail({ run, onCancel, busy, onChanged, resourcesReady, resourceLock, executing }: { executing: boolean; run?: Run; onCancel: () => Promise<string>; busy: boolean; onChanged:(run:Run)=>void;resourcesReady:boolean;resourceLock:ResourceLock }) {
  const [cancelStatus, setCancelStatus] = useState('');
  const [logs, setLogs] = useState<RunLog[]>([]); const [evidence,setEvidence]=useState<RunEvidence|null>(null); const [error, setError] = useState('');
  const [facts,setFacts]=useState<unknown>(null),[loaded,setLoaded]=useState(false);
  const [chosenPhase, setPhase] = useState<Run['phase'] | null>(null);
  const [chosenView, setView] = useState<EvidenceView | null>(null);
  const review = useReview(run);
  async function requestCancel() {
    setCancelStatus('取消请求中…');
    setCancelStatus(await onCancel());
  }
  const cursor = useRef(0);
  const runId = run?.id;
  const running = run?.state === 'running';
  const uncertain = run?.state === 'failed' || run?.state === 'interrupted';
  useEffect(() => {
    if (!runId) return;
    let logsComplete = false;
    const path = `/api/runs/${runId}`;
    return pollVisible(async signal => {
      if (pendingDetails.has(runId)) return 300;
      const batch = [
        get<unknown>(path + '/facts'),
        logsComplete ? [] : get<RunLog[]>(path + '/logs?after=' + cursor.current),
        get<RunEvidence>(path + '/evidence'),
      ] as const;
      pendingDetails.add(runId);
      void Promise.allSettled(batch).then(() => pendingDetails.delete(runId));
      const [history, entries, proof] = await Promise.all(batch);
      if (signal.aborted) return;
      if (entries.length) {
        cursor.current = entries.at(-1)!.sequence;
        setLogs(previous => previous.concat(entries));
      }
      setEvidence(proof);
      setFacts(history);
      setLoaded(true);
      setError('');
      logsComplete = !running;
      if (running) return 300;
      if (uncertain) return 1000;
    }, err => {
      setError(message(err));
      return running ? 300 : 1000;
    }).stop;
  }, [runId, running, uncertain]);
  if (!run) return null;
  const selectedPhase = chosenPhase ?? run.phase;
  const view = chosenView ?? initialView(run);
  const hasReview = hasHumanReview(run);
  const enabledPhases: readonly Run['phase'][] = run.execution_mode === 'mock' || run.input_snapshot.execution?.review_identity
    ? phases : run.input_snapshot.verification ? ['prepare', 'agent', 'test'] : ['prepare', 'agent'];
  const awaitProof = run.execution_mode === 'real' && run.state === 'succeeded' && !!run.input_snapshot.verification;
  const verified = awaitProof && !error && evidence?.verification?.outcome === 'passed' && evidence.verification.version_match === 'match';
  return <section aria-label="运行结果">
    <div className="section-heading run-heading"><h2>本次目标</h2>
      <span data-testid="current-phase" className="hint">输入版本 v{run.input_snapshot.task.revision} · {run.execution_mode === 'mock' ? '演示' : '本机 Codex'} · 当前阶段 · {phaseLabels[run.phase]}</span>
      <span data-testid="run-state" className={`badge ${awaitProof && !verified ? 'muted' : run.state}`}>{verified ? '验证命令通过 · 捕获版本一致' : stateLabel(run)}</span></div>
    <section aria-label="本次冻结目标">
      <p className="frozen-goal" data-testid="frozen-goal">{run.input_snapshot.task.goal}</p>
      <ul className="dod-list">{run.input_snapshot.task.definition_of_done.map((item,index)=><li key={index}>{item}</li>)}</ul>
      <div className="run-meta"><code>{run.input_snapshot.task.repository_path}</code><code data-testid="run-id">{run.id}</code>
        <span data-testid="historical-resource" className="hint">本次历史执行 · {run.execution_mode==='mock'?'mock 没有 OS 资源证据':error?'历史执行事实无法确认，执行证据暂不可更新':!loaded?'正在读取执行事实':facts&&typeof facts==='object'&&'resource_state' in facts?facts.resource_state==='safe'?'当时已确认安全':`当时资源状态 ${String(facts.resource_state)}，不代表当前安全`:'未记录资源事实'}</span>
      </div>
    </section>
    {run.execution_mode==='real'&&run.state==='failed'&&loaded&&!error&&!!facts&&typeof facts==='object'&&'trigger' in facts&&facts.trigger==='timeout'&&<p data-testid="execution-timeout" className="warning">{run.terminal_reason==='initial_capture_error'?'验证前版本捕获超时，未启动验证命令。':run.phase==='agent'?'Agent 执行超时，未进入后续验证或审核。':'本次受控进程超时，请查看验证与捕获证据。'}</p>}
    {run.execution_mode === 'real' && run.state === 'failed' && <FailureEvidence run={run} evidence={evidence} stale={!!error}/>}
    {run.state!=='completed'&&<p data-testid="next-step" className="next-step">下一步 · {!resourcesReady?'等待本地服务恢复读取，当前资源状态无法确认。':resourceLock?'先检查当前持锁对象与受控进程，保留本次记录。':run.state==='running'?'观察执行，或请求取消并等待停止确认。':run.state==='waiting_review'?'核对本次目标、变更和验证结果，再作出人工决定。':run.execution_mode==='mock'?'本次演示没有真实交付。可调整目标后再次运行。':run.state==='interrupted'?'停止事实未知，保留历史并核对受控进程，不要自动重试。':'保留证据，调整任务后显式发起下一次尝试。'}</p>}
    {run.state === 'running' && cancelStatus && <p role="status" data-testid="cancel-status">{cancelStatus}</p>}
    {run.state === 'running' && <button type="button" className="danger" onClick={requestCancel} disabled={busy}>{run.execution_mode === 'mock' ? '取消 mock Run' : run.input_snapshot.verification ? '请求取消 Run' : '请求取消 Codex'}</button>}
    {run.execution_mode === 'mock' && run.state === 'interrupted' && <p className="warning">服务重启时未完成的 mock 已标为 interrupted，不会自动续跑或补写成功。可保留历史并发起新的尝试。</p>}
    {!['running','waiting_review','completed'].includes(run.state) && !(run.execution_mode === 'real' && run.state === 'failed') && <p className="terminal-reason">{run.terminal_reason}<br />{run.execution_mode === 'mock' ? '这不是代码交付或 OS 进程终止证据。' : run.input_snapshot.verification ? '验证仅为命令与捕获版本证据，不代表全部 DoD。Review / Delivery 仍关闭。' : '仅为 Agent 阶段结果；未执行 Verification，尚无 Review 或交付。资源未知时禁止新运行。'}</p>}
    <nav className="evidence-nav" aria-label="证据导航">{views.map(item =>
      <button type="button" key={item} aria-current={view === item ? 'page' : undefined}
        onClick={() => setView(item)}>{item}</button>)}</nav>
    {view === '概览' && <section aria-label="证据概览">
      <h3>证据概览</h3>
      {evidence ? <p>已取得 {evidence.stages.length} 项执行阶段记录、{evidence.captures.length} 份版本捕获及 {logs.length} 条运行日志。</p> : <p>{error ? '执行证据暂不可更新。' : '正在读取本次记录…'}</p>}
    </section>}
    {loaded && !hasReview && (view==='概览'||view==='交付') && <>
      {(!evidence?.captures.length || !run.input_snapshot.verification) && <p className="hint">{!evidence?.captures.length?'未形成可读取变更证据。 ':''}{!run.input_snapshot.verification?'本次未执行验证。':''}</p>}
      <UnreviewedPackage run={run} context={review.context} unavailable={!resourcesReady || review.stale}/>
    </>}
    {(run.execution_mode === 'real' || view === '验证') && <section aria-label="验证证据" className="verification-evidence">
      <h3>本次验证</h3><VerificationSummary run={run} evidence={evidence} stale={!!error} main/>
      {view === '验证' && <>
        <p className="hint">以下为本次 Run 保存的版本。当前 Workspace 未重新检查。</p>
        <Captures evidence={evidence}/>
        <VerificationOutput evidence={evidence}/>
      </>}
    </section>}
    {hasReview && <ReviewPanel executing={executing} run={run} evidence={evidence} review={review} view={view} onChanged={onChanged} resourcesReady={resourcesReady} resourceLock={resourceLock}/>}
    {view === '变更' && <section aria-label="捕获变更"><h3>版本捕获</h3><Captures evidence={evidence}/></section>}
    {!loaded&&!error&&<p role="status">正在读取执行证据与日志…</p>}
    {error&&<p role="alert" className="error">执行证据暂不可更新，旧记录已过期。{error}</p>}
    {(view === '输出' || view === '概览') && <details key={view} open={view === '输出'}><summary>执行日志 · {loaded?`${logs.length} 条`:'正在读取'}</summary>
    <div className="log-heading"><h3>{run.execution_mode === 'mock' ? '持久化模拟日志' : run.input_snapshot.verification ? 'Run 执行日志' : 'Codex 执行日志'}</h3><span>{logs.length} 条{running && ' · 自动刷新'}</span></div>
    <div role="log" aria-label={run.execution_mode === 'mock' ? '持久化模拟日志' : run.input_snapshot.verification ? 'Run 执行日志' : 'Codex 执行日志'} aria-live="polite" className="logs">{logs.map(log => <p key={log.sequence}><time dateTime={log.created_at}>{new Date(log.created_at).toLocaleTimeString('zh-CN', { hour12: false })}</time><span>{log.message}</span></p>)}</div></details>}
    {view === '输出' && <OutputFrames rows={evidence?.output} label="阶段输出"/>}
    <nav className="phase-nav" aria-label="运行步骤">{phases.map(phase =>
      <button type="button" key={phase} aria-label={phaseLabels[phase]} aria-current={selectedPhase === phase ? 'step' : undefined}
        onClick={() => setPhase(phase)}>{phaseLabels[phase]}{!enabledPhases.includes(phase) && <small>未启用</small>}</button>)}</nav>
    <StageInspection phase={selectedPhase} run={run} evidence={evidence} stale={!!error} context={review.context} reviewUnavailable={!resourcesReady || review.stale}/>
    {loaded&&<details><summary>本次历史执行事实</summary><pre>{JSON.stringify(facts,null,2)}</pre></details>}
    {run.input_snapshot.execution && <p className="hint">仅限可信的本地环境，独立工作副本不提供沙箱隔离。<br />基线 <code>{run.input_snapshot.execution.base_revision}</code><br />工作副本 <code>{run.input_snapshot.execution.workspace_path}</code></p>}
    <details><summary>不可变输入快照 · v1</summary><pre data-testid="snapshot">{JSON.stringify(run.input_snapshot, null, 2)}</pre></details>
  </section>;
}
type Activity = {lock: ResourceLock; activeWorkId: string | null};

function useInventory() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [activity, setActivity] = useState<Activity>();
  const [status, setStatus] = useState<ReadStatus>('pending');
  const poll = useRef<ReturnType<typeof pollVisible> | null>(null);
  useEffect(() => {
    poll.current = pollVisible(async signal => {
      const [tasks, runs, activity] = await Promise.all([
        get<Task[]>('/api/tasks', signal),
        get<Run[]>('/api/runs', signal),
        get<Activity>('/api/activity', signal),
      ]);
      if (signal.aborted) return;
      setTasks(tasks);
      setRuns(runs);
      setActivity(activity);
      setStatus('current');
      if (activity.lock || runs.some(run => run.state === 'running')) return 300;
      return tasks.length || activity.activeWorkId ? 1100 : 4000;
    }, error => {
      setStatus({error: `暂时无法连接本地服务：${message(error)}。记录保存在本地数据库；服务恢复后将继续读取。`});
      return 300;
    }, () => setStatus(pauseRead));
    return poll.current.stop;
  }, []);

  function refresh() {
    void poll.current?.refresh();
  }
  function savedTask(task: Task) {
    setTasks(previous => [task, ...previous.filter(item => item.id !== task.id)]);
    refresh();
  }
  function startedRun(run: Run) {
    // A delayed start receipt may already have been overtaken by a poll.
    setRuns(previous => previous.some(item => item.id === run.id) ? previous : [run, ...previous]);
    refresh();
  }
  function reviewedRun(run: Run) {
    setRuns(previous => previous.map(item => item.id === run.id ? run : item));
    refresh();
  }
  return {
    tasks, runs, activity, resourcesReady: status === 'current',
    connectionError: typeof status === 'object' ? status.error : '',
    savedTask, startedRun, reviewedRun, refresh,
  };
}

function App() {
  const {tasks, runs, activity, resourcesReady, connectionError, savedTask, startedRun, reviewedRun, refresh} = useInventory();
  const {lock: resourceLock, activeWorkId} = activity ?? {lock: null, activeWorkId: null};
  const loaded = !!activity;
  const [repositoryFilter, setRepositoryFilter] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const [verificationChoice,setVerificationChoice]=useState<VerificationChoice | null>(null);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const goalField = useRef<HTMLTextAreaElement>(null);
  const attemptField = useRef<HTMLSelectElement>(null);
  const focusAfter = useRef<{selection: Selection; target: 'edit' | 'goal' | 'attempt'} | null>(null);
  const navigation = useWorkbenchNavigation(dirty, saving, destination => {
    focusAfter.current = {selection: destination, target: destination.taskId ? 'edit' : 'goal'};
    setDirty(false);
    setEditorOpen(false);
    setEditorVersion(v => v + 1);
  }, changedTask => {
    setVerificationChoice(null);
    if (changedTask) {
      setError('');
      setEditorOpen(false);
      setDirty(false);
    }
  });
  const {selection, navigate} = navigation;
  useEffect(() => {
    if (navigation.pending && !dialog.current?.open) dialog.current?.showModal();
    if (!navigation.pending && dialog.current?.open) dialog.current.close();
  }, [navigation.pending]);
  useEffect(() => {
    if (editorOpen) goalField.current?.focus();
  }, [editorOpen]);
  useEffect(() => {
    const requested = focusAfter.current;
    if (!requested || saving || navigation.pending ||
        requested.selection.taskId !== selection.taskId || requested.selection.runId !== selection.runId) return;
    const target = requested.target === 'attempt' ? attemptField.current : requested.target === 'edit' ? editButton.current : goalField.current;
    target?.focus();
    focusAfter.current = null;
  });
  function keepDraft() {
    if (navigation.pending) focusAfter.current = {selection, target: 'goal'};
    navigation.stay();
  }
  function newTask() {
    if (navigate('')) {
      focusAfter.current = {selection: {taskId: '', runId: ''}, target: 'goal'};
    }
    setNotice('');
  }
  function openAttempt(taskId: string, runId = '') {
    if (navigate(taskId, runId)) {
      focusAfter.current = {selection: {taskId, runId}, target: runId ? 'attempt' : 'edit'};
    }
  }
  const [nextMode, setMode] = useState<Run['execution_mode']>('mock');
  const [capabilities, setCapabilities] = useState<Capabilities>(checkingCapabilities);
  const [nextScenario, setScenario] = useState<Scenario>('success');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempts, setAttempts] = useState<ReadonlyMap<string, StartAttempt>>(() => new Map());
  useEffect(() => {
    let initial = true;
    return pollVisible(async signal => {
      const next = await (initial ? readSession() : get<Capabilities>('/api/capabilities', signal));
      if (signal.aborted) return;
      initial = false;
      setCapabilities(next);
      return 30000;
    }, err => {
      initial = false;
      setCapabilities({real_execution: false, accept: false, codex_profile: {reason: `当前能力暂不可用：${message(err)}。稍后重新读取。`}});
      return 30000;
    }, () => setCapabilities(checkingCapabilities)).stop;
  }, []);
  const task = tasks.find(t => t.id === selection.taskId);
  const pendingStart = attempts.get(selection.taskId);
  const mode = pendingStart?.mode ?? nextMode;
  const scenario = pendingStart?.scenario ?? nextScenario;
  const currentChoice = verificationChoice && mode === 'real' && verificationChoice.taskId === task?.id &&
    verificationChoice.revision === task.revision && verificationChoice.runId === selection.runId ? verificationChoice : null;
  const verification = pendingStart ? pendingStart.verification : currentChoice;
  const selectedRun = runs.find(r => r.id === selection.runId);
  const wrongOwner = !!selectedRun && (!task || selectedRun.task_id !== task.id);
  const invalidSelection = loaded && (wrongOwner || !!selection.taskId && !task || !!selection.runId && !selectedRun);
  const run = wrongOwner ? undefined : selectedRun;
  const repositories = [...new Set(tasks.map(item => item.repository_path))].sort();
  const latestRunByTask = new Map<string, Run>();
  for (const candidate of runs) {
    if (!latestRunByTask.has(candidate.task_id)) latestRunByTask.set(candidate.task_id, candidate);
  }
  const waiting = runs.filter(r => r.state === 'waiting_review');
  const pendingReviews = new Set(waiting.map(r => r.task_id));
  const taskStatus = (item: Task) => pendingReviews.has(item.id) ? 'review' : item.state;
  const visibleTasks = tasks.filter(item => (!repositoryFilter || item.repository_path === repositoryFilter)
    && item.goal.toLowerCase().includes(search.trim().toLowerCase())
    && (!statusFilter || taskStatus(item) === statusFilter || (statusFilter === 'blocked'
      && ['failed', 'interrupted'].includes(latestRunByTask.get(item.id)?.state ?? ''))));

  const active = runs.find(r => r.state === 'running');
  const executing = !!active || !!activeWorkId;
  const taskWaiting = !!task && pendingReviews.has(task.id);
  const otherReviews = waiting.filter(r => r.id !== run?.id);
  const viewingReview = run?.state === 'waiting_review';
  const canStart = resourcesReady && !resourceLock && !executing && !taskWaiting && !busy && !saving && !dirty &&
    (mode !== 'real' || capabilities.real_execution);
  const selectedLoading=!loaded&&!!(selection.taskId||selection.runId);
  const taskRuns = task ? runs.filter(r => r.task_id === task.id) : runs;
  async function start() {
    if (!canStart || invalidSelection || !task) return; setBusy(true); setError(''); setNotice('');
    const request = pendingStart ?? {taskId: task.id, scenario, mode, id: crypto.randomUUID(), verification};
    if (!pendingStart) setAttempts(new Map(attempts).set(task.id, request));
    function resolved() {
      setAttempts(previous => {
        const next = new Map(previous);
        next.delete(request.taskId);
        return next;
      });
      setVerificationChoice(null);
    }
    try {
      const result = await api<{ run: Run; replay: boolean }>(`/api/tasks/${request.taskId}/runs`, 'POST',
        request.mode === 'mock' ? { execution_mode: 'mock', scenario: request.scenario, request_id: request.id } : { execution_mode: 'real', request_id: request.id, ...(request.verification ? {verify:true,expected_task_revision:request.verification.revision}: {}) });
      startedRun(result.run);
      resolved();
      openAttempt(result.run.task_id, result.run.id);
      setNotice(result.replay ? '已找回上次的运行，没有重复启动' : result.run.execution_mode === 'mock' ? '已开始演示，未启动真实 Codex' : '已启动 Codex，结果尚未验证');
    } catch (err) {
      if (isStartRejection(err, request, !!pendingStart)) {
        resolved();
        setError(err.code === 'TASK_CHANGED' ? `${message(err)}。请重新选择当前保存的验证命令。` : message(err));
      } else setError(`${message(err)}。再次点击将重试同一个请求，不覆盖历史。`);
    }
    finally { setBusy(false); }
  }
  async function cancel() {
    if (!run || busy || run.state !== 'running') return '';
    setBusy(true); setError('');
    try {
      await api<Run>(`/api/runs/${run.id}/cancel`, 'POST', {});
      refresh();
      return '已收到取消请求，停止未确认。';
    } catch (err) {
      return '尚未确认收到请求。可重新请求取消。' + message(err);
    } finally { setBusy(false); }
  }
  const runControl = task && !invalidSelection && <section className="panel run-control"><h3>下一次运行 · v{task.revision}</h3><code className="identity">{task.id}</code><p className="task-state">{taskWaiting ? '这项任务有待审核的成果，请先处理这一版。' : {ready:'ready · 待执行',review:'等待审核本次结果，暂不能启动新运行',done:'done · 已接受可重放交付物',blocked:'已拒绝结果，资源仍待核对'}[task.state]}</p>
            <label htmlFor="execution-mode">执行方式</label><select id="execution-mode" value={mode} disabled={busy || !!pendingStart} onChange={e => {setMode(e.target.value as Run['execution_mode']);setVerificationChoice(null);}}><option value="mock">模拟 · 不读取仓库</option><option value="real" disabled={!capabilities.real_execution}>Codex · 本机 Windows</option></select>
            {mode === 'mock' && <><label htmlFor="scenario">模拟场景</label><select id="scenario" value={scenario} disabled={busy || !!pendingStart} onChange={e => setScenario(e.target.value as Scenario)}><option value="success">成功 · 固定模拟步骤</option><option value="failure">失败 · 模拟 Agent 阶段失败</option><option value="cancel">取消 · 固定模拟取消</option></select></>}
            {mode==='real' && <div className="verification-choice"><label><input type="checkbox" checked={!!verification} disabled={busy||!!pendingStart}
              onChange={e=>setVerificationChoice(e.target.checked ? {taskId:task.id,runId:selection.runId,revision:task.revision,command:task.verification_draft.command,timeout:task.verification_draft.timeout_seconds} : null)} /> 本次执行验证</label>
              <p className="hint">勾选后，Codex 成功且安全退出时才运行下方已保存的命令。</p>
              <pre>{verification?.command ?? task.verification_draft.command}</pre>
              <p className="hint">任务 v{verification?.revision ?? task.revision} · {verification?.timeout ?? task.verification_draft.timeout_seconds} 秒 · Windows PowerShell · 独立工作副本</p></div>}
            {pendingStart && !busy && <p className="hint">上次启动结果尚未确认。再次启动会重试同一个请求，沿用当时的配置。</p>}
            <button type="button" className="primary full" disabled={!canStart} onClick={() => void start()}>{busy ? '操作中…' : mode === 'mock' ? '开始演示' : '启动 Codex'}</button><p className="hint">{mode === 'mock' ? '每次演示单独保存，不会读写仓库或执行命令。取消只停止模拟。' : `仅限可信的本地环境，保留 Codex 原生权限限制。只支持干净的普通 Git 仓库，工作副本不提供沙箱隔离。Codex 最长 ${agentTimeoutMs / 60000} 分钟，验证使用所选超时。取消需等待停止和输出收尾确认。`}</p>
          </section>;
  return <>
    <header>
      <div className="brand"><Brand /></div>
      <nav aria-label="返回工作台" className="workspace-links">
        {previousWork && <a className="back-home" href={previousWork.href}>{previousWork.label}</a>}
        <a className="back-home" href="/">工作首页</a>
      </nav>
      <Appearance />
    </header>
    <main>
      <div className="workbench-heading"><h1>代码工作台</h1>
      <div className="mode-banner">
        <strong>{capabilities.real_execution ? '本机 Codex 可用' : '仅演示'}</strong>
        <span>{capabilities.real_execution
          ? capabilities.accept ? '你可以检查、验收并下载改动。' : '可以运行检查，暂不能验收或下载。'
          : '演示不读取仓库，也不会改动文件。'}</span>
        <details>
          <summary>环境详情</summary>
          <p>{capabilities.codex_profile.reason}</p>
          {resourcesReady && !resourceLock && <span data-testid="current-resource">当前未持锁。</span>}
        </details>
      </div></div>
      {connectionError && <p role="alert" className="error">{connectionError}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {activeWorkId && resourcesReady ? <p className="active-strip">工作首页有一项工作正在执行或占用资源。
        <a href={`/?work=${encodeURIComponent(activeWorkId)}`}>查看进行中的工作</a>
      </p> : (!resourcesReady || resourceLock) && <div role={resourceLock?'alert':undefined} data-testid="current-resource" className="warning">
        {!resourcesReady ? '当前资源状态无法确认，暂停新运行。'
          : runs.some(item=>item.id===resourceLock?.run_id && item.state==='running')
            ? '当前全局持锁，运行进行中，已阻止新运行。可观察执行或请求取消。'
            : '当前全局持锁，已阻止新运行。停止状态尚未确认，资源锁保持。请保留历史并检查受控进程。'}
        {resourceLock && <>
          <span>{!resourcesReady?'上次读取的持锁对象 · ':''}{resourceLock.run_id??resourceLock.task_id??'准备中的请求'}</span>
          <button type="button" className="link" onClick={()=>{
            const locked = runs.find(r=>r.id===resourceLock.run_id);
            if(locked) openAttempt(locked.task_id,locked.id);
            else if(resourceLock.task_id) navigate(resourceLock.task_id);
          }}>{resourceLock.run_id?'查看阻塞 Run':'查看准备中的 Task'}</button>
        </>}
      </div>}
      {!loaded&&<p data-testid="history-loading" role="status">正在读取本地任务与运行历史…</p>}
      {loaded&&selection.runId&&!selectedRun&&<p className="warning">所选 Run 不存在。请从运行历史选择已有记录。</p>}
      {wrongOwner && <section className="warning"><strong>运行不属于当前任务</strong> <button type="button" onClick={() => navigate(selectedRun.task_id, selectedRun.id)}>打开 Run 所属任务</button></section>}
      {loaded && selection.taskId && !task && <p className="warning">所选任务不存在，请从任务列表重新选择。</p>}
      {active && run?.id !== active.id && <div className="active-strip">另有一次运行正在执行。<button type="button" className="link" onClick={() => openAttempt(active.task_id, active.id)}>查看活动运行</button></div>}
      {otherReviews.length > 0 && <nav className="active-strip review-queue" aria-label={viewingReview ? '其他待审核结果' : '全部待审核结果'}>
        <span>{viewingReview ? '另有' : '共'} {otherReviews.length} 项待审核</span>
        {otherReviews.map(item => <button key={item.id} type="button" className="link" title={item.id} onClick={() => openAttempt(item.task_id, item.id)}>
          查看待审核 Run · {item.input_snapshot.task.goal}
        </button>)}
      </nav>}
      <div className="workspace">
        <aside className="panel task-list"><div className="section-heading">
          <h2>任务</h2>
          <button className="link" type="button" disabled={busy} onClick={newTask}>＋ 新建任务</button>
        </div>
          {tasks.length > 0 && <>
          <label htmlFor="repo-filter">仓库筛选</label><select id="repo-filter" value={repositoryFilter} onChange={e => setRepositoryFilter(e.target.value)}>
            <option value="">全部仓库</option>{repositories.map(path => <option key={path} value={path}>{path}</option>)}</select>
          <label>搜索任务<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
          <label htmlFor="status-filter">任务状态</label><select id="status-filter" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="">全部状态</option><option value="review">待审核</option><option value="blocked">需处理</option></select>
          {(search || repositoryFilter || statusFilter) && <button type="button" className="link" onClick={() => {setSearch(''); setRepositoryFilter(''); setStatusFilter('');}}>清除筛选</button>}
          </>}
          {!loaded ? null : tasks.length === 0 ? <p className="empty-note">还没有任务。保存后会显示在这里。</p> : !visibleTasks.length ? <p>没有匹配的任务</p> : visibleTasks.map(t => {
            const latest = latestRunByTask.get(t.id);
            const issue = latest?.state === 'failed' ? latest.execution_mode === 'mock' ? '上次模拟失败' : '上次运行失败'
              : latest?.state === 'interrupted' ? latest.execution_mode === 'mock' ? '上次模拟中断' : '上次停止状态未知' : null;
            return <button type="button" key={t.id} className={`task-card ${t.id === task?.id ? 'selected' : ''}`}
              aria-label={`查看任务 ${t.goal}`} aria-describedby={`state-${t.id}`} aria-current={t.id === task?.id ? 'page' : undefined}
              onClick={() => { if (!busy) openAttempt(t.id, latest?.id); }}>
              <strong>{t.goal}</strong>
              <small id={`state-${t.id}`} className={issue ? 'task-issue' : undefined}>
                {issue ?? (latest?.state === 'running' ? stateLabel(latest) : {ready:'待执行',review:'待审核',done:'已接受交付',blocked:'资源待核对'}[taskStatus(t)])} · v{t.revision}
              </small>
              <code>{t.repository_path}</code>
            </button>;
          })}
        </aside>
        <div className="work-content">
        {!invalidSelection && <div className="panel task-panel">
          {task && <div className="task-heading">
            <div><h2>{task.goal}</h2><code>{task.repository_path}</code></div>
            {run && !editorOpen && <span className="badge muted">v{task.revision}</span>}
          </div>}
          {!selectedLoading && <>
            {task && <button ref={editButton} type="button" aria-label="编辑输入" aria-expanded={run ? editorOpen : undefined} aria-controls="task-editor"
              disabled={saving} onClick={() => !run ? goalField.current?.focus() : editorOpen ? navigation.closeEditor() : setEditorOpen(true)}>编辑下一次运行的任务输入</button>}
            <div id="task-editor" hidden={!!run && !editorOpen}>
              {(!run || editorOpen) && <TaskForm key={`${task?.id ?? 'new'}-${editorVersion}`} task={task} goalRef={goalField} onDirty={setDirty} onSaving={setSaving} onFailure={navigation.stay} onSaved={saved => {
                savedTask(saved);
                setVerificationChoice(null);
                focusAfter.current = {selection: {taskId: saved.id, runId: run?.id ?? ''}, target: 'edit'};
                setEditorOpen(false);
                if (navigation.pending) navigation.proceed();
                else if (saved.id !== task?.id) navigate(saved.id, '', true);
                setNotice('任务已保存');
              }}/>}
            </div>
          </>}

        </div>}
        {task && taskRuns.length > 0 && <div className="panel run-panel">
          <div className="attempt-select"><label htmlFor="attempt-select">运行尝试</label><select ref={attemptField} id="attempt-select" value={run?.id ?? ''} onChange={e => navigate(task.id, e.target.value)}>
            <option value="">选择一次运行</option>
            {taskRuns.map(item => <option key={item.id} value={item.id}>{new Date(item.created_at).toLocaleString('zh-CN')} · v{item.input_snapshot.task.revision} · {stateLabel(item)} · {item.id}</option>)}
          </select></div>
          {!selectedLoading&&!invalidSelection&&<RunDetail executing={executing} key={run?.id??'empty'} resourcesReady={resourcesReady} resourceLock={resourceLock} run={run} onCancel={cancel} busy={busy} onChanged={reviewedRun} />}
        </div>}
        <div className="attempt-tools">
          {runControl}
          <section className="panel history"><div className="section-heading"><h2>运行历史</h2><span className="hint">{taskRuns.length} 次尝试</span></div>
            {!loaded ? <p className="empty-note">正在读取运行历史…</p> : taskRuns.length === 0 ? <p className="empty-note">还没有处理记录。演示不会产生真实交付。</p> : taskRuns.map(r => <button type="button" aria-current={r.id === run?.id ? 'true' : undefined} className={`history-item ${r.id === run?.id ? 'selected' : ''}`} key={r.id} onClick={() => openAttempt(r.task_id, r.id)}><span><strong>{stateLabel(r)} · v{r.input_snapshot.task.revision}</strong><small>{new Date(r.created_at).toLocaleString('zh-CN')} · {r.execution_mode === 'mock' ? '演示' : r.input_snapshot.verification ? '含验证' : '仅执行'}</small><code>{r.id}</code></span><span className="badge mock">{r.execution_mode}</span></button>)}
          </section>
        </div>
        </div>
      </div>
      <dialog ref={dialog} aria-labelledby="draft-title" onCancel={e => {e.preventDefault(); if (!saving) keepDraft();}}>
        <h2 id="draft-title">保留这次输入修改？</h2>
        <p>保存后可在下次运行使用这些输入。</p>
        <div className="draft-actions">
          <button disabled={saving} onClick={keepDraft}>留在当前任务</button>
          <button disabled={saving} onClick={navigation.proceed}>放弃修改</button>
          <button disabled={saving} className="primary" type="submit" form="task-input">{saving ? '保存中…' : '保存并继续'}</button>
        </div>
      </dialog>
      <footer>历史保存在本机，关闭页面后可继续查看。接受改动不会自动合并或发布。</footer>
    </main>
  </>;
}
createRoot(document.getElementById('root')!).render(<App />);
