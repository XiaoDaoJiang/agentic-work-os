import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import type { WorkResult } from './work-contract.js';
import { migrate } from './migrations.js';
import { ApiError, parseTaskInput, parseTaskCreation, parseStartInput, type TaskData, type Task, type Run, type RunLog, type Phase, type RealSnapshot, type VerificationSelection, type FrozenVerification, type RunEvidence, type VerificationResult, type ExecutionStage, type CapturedVersion, type ExecutionTerminal, type Artifact, type ReviewRequest, type ReviewDecision, type ResourceCheck } from './contracts.js';

type Row = Record<string, SQLOutputValue>;
type ActiveRun = Pick<Run, 'id' | 'task_id' | 'state' | 'phase'>;
const now = () => new Date().toISOString();
export class Store {
  readonly db: DatabaseSync;
  private closed = false;
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    try { this.db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;'); migrate(this.db); }
    catch (error) { this.db.close(); this.closed = true; throw error; }
  }
  close() { if (!this.closed) { this.db.close(); this.closed = true; } }
  schemaVersion() { return Number(this.db.prepare('PRAGMA user_version').get()!.user_version); }
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  task(row: Row): Task {
    const { input_json, ...metadata } = row;
    return { ...metadata, ...JSON.parse(String(input_json)) } as Task;
  }
  run(row: Row): Run {
    const { request_id: _request, input_snapshot, ...metadata } = row;
    return { ...metadata, input_snapshot: JSON.parse(String(input_snapshot)) } as Run;
  }
  listTasks(): Task[] { return this.db.prepare('SELECT * FROM tasks ORDER BY created_at DESC,id').all().map(r => this.task(r)); }
  getTask(id: string, seenRevision?: number): Task {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Task 不存在');
    if (seenRevision !== undefined && row.revision !== seenRevision)
      throw new ApiError(409, 'TASK_CHANGED', '工作已在其他页面修改，请核对最新目标和目录。');
    return this.task(row);
  }
  projectMaterials(taskId: string): WorkResult['outputs'] {
    const row = this.db.prepare('SELECT files_json FROM project_materials WHERE task_id=?').get(taskId);
    return row ? JSON.parse(String(row.files_json)) : [];
  }
  createTask(value: unknown, materials: WorkResult['outputs'] = []): Task {
    const { requestId, input } = parseTaskCreation(value);
    if (materials.length && !input.workspace_mode) throw new ApiError(400,'INVALID_INPUT','请选择材料的执行位置');
    const saved = materials.length ? {...input,material_names: materials.map(file=>file.name)} : input;
    const taskId = `task_${requestId ?? randomUUID()}`;
    return this.transaction(() => {
      const existing = requestId && this.db.prepare('SELECT * FROM tasks WHERE id=?').get(taskId);
      if (existing) {
        if (existing.revision !== 1 || existing.input_json !== JSON.stringify(saved) || JSON.stringify(materials) !== JSON.stringify(this.projectMaterials(taskId)))
          throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', '已保存的工作与这次要求不同，请在工作记录中核对。');
        return this.task(existing);
      }
      this.insertTask(taskId, saved);
      if (materials.length) this.db.prepare('INSERT INTO project_materials(task_id,files_json) VALUES (?,?)').run(taskId,JSON.stringify(materials));
      return this.getTask(taskId);
    });
  }
  insertTask(id: string, input: TaskData) {
    const at = now();
    this.db.prepare("INSERT INTO tasks VALUES (?,1,'mock','ready',?,?,?)").run(id, JSON.stringify(input), at, at);
  }
  updateTask(id: string, value: unknown, seenRevision?: number): Task {
    const input = parseTaskInput(value);
    return this.transaction(() => {
      const {material_names} = this.getTask(id, seenRevision);
      const saved = material_names ? {...input,material_names} : input;
      this.db.prepare("UPDATE tasks SET revision=revision+1,state=CASE WHEN state='blocked' THEN 'blocked' ELSE 'ready' END,input_json=?,updated_at=? WHERE id=?").run(JSON.stringify(saved), now(), id);
      return this.getTask(id);
    });
  }
  listRuns(taskId?: string): Run[] {
    return (taskId ? this.db.prepare('SELECT * FROM runs WHERE task_id=? ORDER BY created_at DESC,id').all(taskId)
      : this.db.prepare('SELECT * FROM runs ORDER BY created_at DESC,id').all()).map(r => this.run(r));
  }
  isWorkRun(id: string) {
    return !!this.db.prepare('SELECT 1 FROM runs r JOIN work_requests w ON w.task_id=r.task_id WHERE r.id=? LIMIT 1').get(id);
  }
  getRun(id: string): Run {
    const row = this.db.prepare('SELECT * FROM runs WHERE id=?').get(id);
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Run 不存在'); return this.run(row);
  }
  activeRun(): ActiveRun | null {
    const row = this.db.prepare("SELECT id, task_id, state, phase FROM runs WHERE state='running'").get();
    return row ? row as ActiveRun : null;
  }
  private assertIdle(taskId?: string) {
    const active = this.activeRun();
    if (active) throw new ApiError(409, 'ACTIVE_RUN', '已有工作正在执行，请等待完成或确认停止。', undefined, active.id);
    if (taskId) {
      const waiting = this.db.prepare("SELECT id FROM runs WHERE task_id=? AND state='waiting_review'").get(taskId);
      if (waiting) throw new ApiError(409, 'ACTIVE_RUN', '请先处理这项工作的待验收成果。', undefined, String(waiting.id));
    }
  }
  activity() {
    const active = this.activeRun();
    const lock = this.resourceLock();
    const owner = active?.task_id ?? (lock?.run_id ? this.getRun(lock.run_id).task_id : lock?.task_id);
    return {busy: !!(active || lock), lock, activeWorkId: owner?.startsWith('work_') ? owner : null};
  }
  private replay(row: Row, seenRevision?: number) {
    const run = this.run(row);
    if (seenRevision !== undefined && run.input_snapshot.task.revision !== seenRevision)
      throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', '这次提交已用于其他版本，请核对工作记录。');
    return run;
  }
  startRun(taskId: string, value: unknown, seenRevision?: number): { run: Run; replay: boolean } {
    const input = parseStartInput(value);
    return this.transaction(() => {
      const existing = this.db.prepare('SELECT * FROM runs WHERE request_id=?').get(input.request_id);
      if (existing) {
        if (existing.task_id !== taskId || existing.scenario !== input.scenario || existing.execution_mode !== 'mock') {
          throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key 已用于不同的 Task 或模拟场景');
        }
        return { run: this.replay(existing, seenRevision), replay: true };
      }
      const task = this.getTask(taskId, seenRevision);
      this.assertResourcesAvailable();
      this.assertIdle(taskId);
      const id = `run_${randomUUID()}`;
      this.db.prepare("UPDATE tasks SET state='ready' WHERE id=?").run(taskId);
      const snapshot: Run['input_snapshot'] = { snapshot_version: 1, execution_mode: 'mock', scenario: input.scenario, task };
      this.db.prepare("INSERT INTO runs VALUES (?,?,?,?,'mock','running','prepare',?,?,NULL,NULL)")
        .run(id, taskId, input.request_id, input.scenario, JSON.stringify(snapshot), now());
      this.log(id, '模拟开始；输入已冻结。未读取仓库，未进行 Git / Workspace / Codex preflight。');
      return { run: this.getRun(id), replay: false };
    });
  }
  private log(id: string, message: string) {
    const mode = this.getRun(id).execution_mode;
    this.db.prepare(`INSERT INTO run_logs (run_id,sequence,execution_mode,created_at,message)
      SELECT ?,COALESCE(MAX(sequence),0)+1,?,?,? FROM run_logs WHERE run_id=?`)
      .run(id, mode, now(), `[${mode}] ${message}`, id);
  }
  getLogs(id: string, after = 0): RunLog[] {
    this.getRun(id);
    return this.db.prepare('SELECT * FROM run_logs WHERE run_id=? AND sequence>? ORDER BY sequence').all(id, after) as unknown as RunLog[];
  }
  appendProgress(id: string, phase: Phase, message: string): boolean {
    return this.transaction(() => {
      if (this.getRun(id).state !== 'running') return false;
      this.db.prepare('UPDATE runs SET phase=? WHERE id=?').run(phase, id); this.log(id, message); return true;
    });
  }
  finishRun(id: string, state: ExecutionTerminal, phase: Phase, reason: string): Run {
    return this.transaction(() => {
      const run = this.getRun(id); if (run.state !== 'running') return run;
      this.log(id, run.execution_mode === 'mock' ? `${reason}；仅模拟终态 ${state}。无真实交付、无 OS 进程树终止声明；Task 保持 ready。` : `${reason}；已保存中断或终态事实，不续跑后续阶段；已有证据保留，Review / Delivery 仍关闭，Task 保持 ready。`);
      this.db.prepare('UPDATE runs SET state=?,phase=?,finished_at=?,terminal_reason=? WHERE id=?').run(state, phase, now(), reason, id);
      return this.getRun(id);
    });
  }
  recoverInterrupted(): number {
    const active = this.activeRun();
    if (!active) return 0;
    this.finishRun(active.id, 'interrupted', active.phase, 'service_restart_no_resume'); return 1;
  }
  resourceLock(): { run_id: string | null; task_id: string | null; request_id: string | null; facts: unknown } | null {
    const row = this.db.prepare('SELECT * FROM resource_lock WHERE singleton=1').get();
    return row ? { run_id: row.run_id === null ? null : String(row.run_id), task_id: row.task_id === null ? null : String(row.task_id), request_id: row.request_id === null ? null : String(row.request_id), facts: JSON.parse(String(row.facts_json)) } : null;
  }
  assertResourcesAvailable() {
    const lock = this.resourceLock();
    if (lock) throw new ApiError(409, 'RESOURCE_HELD', '资源事实尚未确认安全；禁止启动新 Run，请保留记录并检查本地进程', undefined, lock.run_id ?? undefined);
  }
  recordResourceFacts(id: string, facts: Record<string, unknown>) {
    const current=this.resourceLock();
    const previous=current?.run_id===id?current.facts as Record<string,unknown>:{};
    this.db.prepare('UPDATE resource_lock SET facts_json=? WHERE run_id=?').run(JSON.stringify({...previous,...facts}), id);
  }
  reservePreparation(taskId: string, requestId: string, seenRevision?: number): Task {
    return this.transaction(() => {
      this.assertResourcesAvailable();
      this.assertIdle(taskId);
      const task = this.getTask(taskId, seenRevision);
      this.db.prepare('INSERT INTO resource_lock VALUES (1,NULL,?,?,?)').run(taskId, requestId, JSON.stringify({resource_state:'unknown',resource_lock:'held',reason:'before_git_preflight'}));
      return task;
    });
  }
  failPreparation(requestId: string, resourcesConfirmed: boolean) {
    if (resourcesConfirmed) this.db.prepare('DELETE FROM resource_lock WHERE run_id IS NULL AND request_id=?').run(requestId);
    else this.db.prepare('UPDATE resource_lock SET facts_json=? WHERE run_id IS NULL AND request_id=?').run(JSON.stringify({resource_state:'unknown',resource_lock:'held',reason:'git_preflight_unconfirmed_no_agent_spawned'}),requestId);
  }
  replayRealRun(taskId: string, requestId: string, selection: VerificationSelection = {verify:false}, seenRevision?: number): Run | null {
    const row = this.db.prepare('SELECT * FROM runs WHERE request_id=?').get(requestId);
    if (!row) return null;
    if (row.task_id !== taskId || row.execution_mode !== 'real') throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', '请求 ID 已用于其他执行');
    const run = this.replay(row, seenRevision);
    const previous = run.input_snapshot.verification_selection ?? {verify:false};
    if (previous.verify !== selection.verify || previous.expected_task_revision !== selection.expected_task_revision) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "请求 ID 已用于不同的验证选择或 Task 版本");
    return run;
  }
  startRealRun(taskId: string, requestId: string, execution: RealSnapshot, taskRevision?: number, selection: VerificationSelection = {verify:false}, verification?: FrozenVerification): { run: Run; replay: boolean } {
    return this.transaction(() => {
      const existing = this.replayRealRun(taskId, requestId, selection);
      if (existing) return { run: existing, replay: true };
      const reservation = this.resourceLock();
      if (reservation && !(reservation.run_id === null && reservation.task_id === taskId && reservation.request_id === requestId)) this.assertResourcesAvailable();
      this.assertIdle(taskId);
      const task = this.getTask(taskId); const id = `run_${randomUUID()}`;
      if (taskRevision !== undefined && task.revision !== taskRevision) throw new ApiError(409, 'TASK_CHANGED', '准备期间 Task 已修改，请重新启动以冻结一致的输入');
      this.db.prepare("UPDATE tasks SET state='ready' WHERE id=?").run(taskId);
      const snapshot: Run['input_snapshot'] = { snapshot_version: 1, execution_mode: 'real', scenario: 'success', task, execution, verification_selection: selection, ...(verification ? {verification} : {}) };
      this.db.prepare("INSERT INTO runs VALUES (?,?,?,'success','real','running','prepare',?,?,NULL,NULL)")
        .run(id, taskId, requestId, JSON.stringify(snapshot), now());
      const facts = JSON.stringify({ resource_state: 'unknown', resource_lock: 'held', reason: 'before_spawn' });
      if (reservation) this.db.prepare('UPDATE resource_lock SET run_id=?,task_id=NULL,request_id=NULL,facts_json=? WHERE singleton=1').run(id,facts);
      else this.db.prepare('INSERT INTO resource_lock VALUES (1,?,NULL,NULL,?)').run(id, facts);
      this.log(id, verification ? '已记录本次要求和检查范围，执行期间保持资源锁。' : '已记录本次要求，仅执行 Agent。');
      return { run: this.getRun(id), replay: false };
    });
  }
  artifacts(id: string): Artifact[] {
    return this.db.prepare('SELECT * FROM artifacts WHERE run_id=? ORDER BY type').all(id) as unknown as Artifact[];
  }
  private event(id:string,type:string,payload:unknown) {
    this.db.prepare('INSERT INTO events(run_id,sequence,type,payload_json) SELECT ?,COALESCE(MAX(sequence),0)+1,?,? FROM events WHERE run_id=?').run(id,type,JSON.stringify(payload),id);
  }
  recordInteraction(id:string,type:'interaction.opened'|'interaction.closed',payload:unknown) {
    this.event(id,type,payload);
  }
  getReviewDecision(id:string):ReviewDecision|null {
    return (this.db.prepare('SELECT * FROM review_decisions WHERE run_id=?').get(id) as unknown as ReviewDecision) ?? null;
  }
  replayReview(id:string,request:ReviewRequest):ReviewDecision|null {
    const existing=this.db.prepare('SELECT * FROM review_decisions WHERE run_id=? OR request_id=?').get(id,request.request_id) as unknown as ReviewDecision|undefined;
    if(!existing)return null;
    if(existing.run_id!==id||existing.request_id!==request.request_id||existing.decision!==request.decision||existing.change_package_artifact_id!==request.package_id||existing.change_package_sha256!==request.package_sha256||existing.note!==request.note)
      throw new ApiError(409,'IDEMPOTENCY_CONFLICT','该 Run 已有不同决定，或幂等请求内容不同');
    return existing;
  }
  enterReview(id:string,pkg:Pick<Artifact,'id'|'sha256'>,verification:VerificationResult,facts:Record<string,unknown>) {
    return this.transaction(()=>{
      const run=this.getRun(id);
      if(run.state!=='running'||run.execution_mode!=='real'||!run.input_snapshot.execution?.review_identity)throw new ApiError(409,'REVIEW_UNAVAILABLE','本次 Run 未冻结审核能力');
      const artifacts=this.artifacts(id);
      if(artifacts.length!==4||!artifacts.some(a=>a.type==='change_package'&&a.id===pkg.id&&a.sha256===pkg.sha256))throw new ApiError(409,'PACKAGE_REQUIRED','缺少同 Run 的完整封存证据');
      if(facts.resource_state!=='safe')throw new ApiError(409,'RESOURCE_HELD','资源尚未确认安全');
      this.db.prepare('INSERT INTO execution_facts VALUES (?,?)').run(id,JSON.stringify(facts));
      this.db.prepare('INSERT INTO verification_results VALUES (?,?)').run(id,JSON.stringify(verification));
      this.db.prepare("UPDATE runs SET state='waiting_review',phase='review' WHERE id=?").run(id);
      this.db.prepare("UPDATE tasks SET state=CASE WHEN revision=? THEN 'review' ELSE 'ready' END WHERE id=?").run(run.input_snapshot.task.revision,run.task_id);
      this.event(id,'review.ready',{package_id:pkg.id,package_sha256:pkg.sha256,at:now()});
      this.db.prepare('DELETE FROM resource_lock WHERE run_id=?').run(id);
      return this.getRun(id);
    });
  }
  reserveResourceCheck(id:string,operationId:string,packageSha='',reuse=false) {
    return this.transaction(()=>{
      this.getRun(id);
      const facts={operation_id:operationId,package_sha256:packageSha,resource_state:'unknown',resource_lock:'held',checked_at:now()};
      if(reuse){if(this.resourceLock()?.run_id!==id)throw new ApiError(409,'CHECK_OWNER_CHANGED','资源所有者已变化');this.recordResourceFacts(id,facts);}
      else {this.assertResourcesAvailable();this.assertIdle();this.db.prepare('INSERT INTO resource_lock VALUES (1,?,NULL,NULL,?)').run(id,JSON.stringify(facts));}
      this.event(id,'resource.reconciliation.started',facts);
    });
  }
  recordResourceCheck(id:string,check:ResourceCheck) {
    return this.transaction(()=>{
      const lock=this.resourceLock();
      if(lock?.run_id!==id||(lock.facts as Record<string,unknown>).operation_id!==check.operation_id)throw new ApiError(409,'CHECK_OWNER_CHANGED','资源检查所有者已变化');
      this.event(id,check.resource_state==='safe'&&check.drift==='clear'&&check.replay?'resource.reconciliation.succeeded':'resource.reconciliation.blocked',check);
      if(check.resource_state==='safe')this.db.prepare('DELETE FROM resource_lock WHERE run_id=?').run(id);
      else this.recordResourceFacts(id,{...check,resource_lock:'held'});
    });
  }
  lastResourceCheck(id:string):ResourceCheck|null {
    const row=this.db.prepare("SELECT payload_json FROM events WHERE run_id=? AND type IN ('resource.reconciliation.succeeded','resource.reconciliation.blocked') ORDER BY sequence DESC LIMIT 1").get(id);
    return row?JSON.parse(String(row.payload_json)):null;
  }
  lastSuccessfulReplay(id:string):ResourceCheck|null {
    const row=this.db.prepare("SELECT payload_json FROM events WHERE run_id=? AND type='resource.reconciliation.succeeded' ORDER BY sequence DESC LIMIT 1").get(id);
    return row?JSON.parse(String(row.payload_json)):null;
  }
  decideReview(id:string,request:ReviewRequest):{run:Run;decision:ReviewDecision;replay:boolean} {
    return this.transaction(()=>{
      const previous=this.replayReview(id,request);
      if(previous)return {run:this.getRun(id),decision:previous,replay:true};
      const run=this.getRun(id);
      if(run.state!=='waiting_review')throw new ApiError(409,'REVIEW_UNAVAILABLE','仅待审核 Run 可提交决定');
      if(request.decision!=='reject') {
        this.assertResourcesAvailable();
        this.assertIdle();
      }
      this.db.prepare('INSERT INTO review_decisions VALUES (?,?,?,?,?,?,?)').run(id,request.decision,request.package_id,request.package_sha256,request.request_id,request.note,now());
      this.event(id,'review.decided',request);
      this.db.prepare("UPDATE runs SET state='completed',phase='complete',finished_at=?,terminal_reason=? WHERE id=?").run(now(),`review_${request.decision}`,id);
      const rejectedUnknown=request.decision==='reject'&&this.resourceLock()?.run_id===id;
      this.db.prepare("UPDATE tasks SET state=CASE WHEN ? THEN 'blocked' WHEN revision=? AND ?='accept' THEN 'done' ELSE 'ready' END WHERE id=?").run(rejectedUnknown?1:0,run.input_snapshot.task.revision,request.decision,run.task_id);
      this.event(id,'run.terminal',{state:'completed',decision:request.decision});
      return {run:this.getRun(id),decision:this.getReviewDecision(id)!,replay:false};
    });
  }
  getExecutionFacts(id: string): unknown {
    this.getRun(id); const row = this.db.prepare('SELECT facts_json FROM execution_facts WHERE run_id=?').get(id);
    return row ? JSON.parse(String(row.facts_json)) : null;
  }
  recordStage(id: string, stage: ExecutionStage, facts: Record<string, unknown>) {
    this.db.prepare('INSERT INTO stage_observations VALUES (?,?,?)').run(id,stage,JSON.stringify(facts));
  }
  recordCapture(id: string, point: 'before' | 'after', version: CapturedVersion) {
    this.db.prepare('INSERT INTO captured_versions VALUES (?,?,?)').run(id,point,JSON.stringify(version));
  }
  appendOutput(id: string, stage: ExecutionStage, stream: 'stdout' | 'stderr', text: string) {
    this.db.prepare('INSERT INTO stage_output SELECT ?,COALESCE(MAX(sequence),0)+1,?,?,? FROM stage_output WHERE run_id=?').run(id,stage,stream,text,id);
  }
  getRunEvidence(id: string): RunEvidence {
    this.getRun(id);
    const result = this.db.prepare('SELECT result_json FROM verification_results WHERE run_id=?').get(id);
    return {
      stages:this.db.prepare('SELECT stage,facts_json FROM stage_observations WHERE run_id=? ORDER BY rowid').all(id).map(row=>({stage:row.stage as ExecutionStage,facts:JSON.parse(String(row.facts_json))})),
      captures:this.db.prepare('SELECT point,version_json FROM captured_versions WHERE run_id=? ORDER BY rowid').all(id).map(row=>({point:row.point as 'before'|'after',version:JSON.parse(String(row.version_json))})),
      output:this.db.prepare('SELECT sequence,stage,stream,text FROM stage_output WHERE run_id=? ORDER BY sequence').all(id) as unknown as RunEvidence['output'],
      verification: result ? JSON.parse(String(result.result_json)) : null
    };
  }
  finishRealRun(id: string, state: ExecutionTerminal, reason: string, facts: Record<string, unknown>, safe: boolean, verification?: VerificationResult): Run {
    return this.transaction(() => {
      const run = this.getRun(id);
      if (run.state !== 'running') return run;
      this.db.prepare('INSERT INTO execution_facts VALUES (?,?)').run(id, JSON.stringify(facts));
      if (verification) this.db.prepare('INSERT INTO verification_results VALUES (?,?)').run(id,JSON.stringify(verification));
      if (safe) this.db.prepare('DELETE FROM resource_lock WHERE run_id=?').run(id);
      else {this.db.prepare('INSERT OR IGNORE INTO resource_lock VALUES (1,?,NULL,NULL,?)').run(id,JSON.stringify(facts));this.db.prepare('UPDATE resource_lock SET facts_json=? WHERE run_id=?').run(JSON.stringify(facts), id);}
      this.log(id, `${reason}；资源${safe ? '已确认停止且输出已收尾' : '未知，保持全局锁'}。Review / Delivery 仍关闭；Task 保持 ready。`);
      this.db.prepare("UPDATE runs SET state=?,phase=?,finished_at=?,terminal_reason=? WHERE id=?").run(state, run.phase, now(), reason, id);
      return this.getRun(id);
    });
  }
}

// A SQLite-managed application mutex, not an Agent process-ownership system.
// The OS releases the database lock on crash; no stale PID heuristics or auto unlock.
export function acquireDatabaseMutex(path: string): () => void {
  mkdirSync(dirname(path), { recursive: true });
  const mutex = new DatabaseSync(`${path}.owner.sqlite`);
  try { mutex.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE;'); }
  catch { mutex.close(); throw new Error('DATABASE_IN_USE: another service owns this data directory; no recovery or new Run allowed'); }
  let released = false;
  return () => { if (!released) { released = true; mutex.exec('ROLLBACK'); mutex.close(); } };
}
