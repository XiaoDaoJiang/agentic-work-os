// Pure input/types module: no filesystem, process, credentials or runtime imports.
import type { WorkContext } from './work-contract.js';
export const agentTimeoutMs = 600000;
export interface TaskInput {
  goal: string;
  definition_of_done?: string[];
  repository_path: string;
  workspace_mode?: 'local' | 'worktree';
  verification_draft?: { command: string; timeout_seconds: number };
}
export type TaskData = (TaskInput & { work?: never }) | { goal: string; work: WorkContext };
export type Task = TaskData & {
  material_names?: string[];
  id: string; revision: number; state: 'ready' | 'review' | 'done' | 'blocked'; execution_mode: 'mock';
  created_at: string; updated_at: string;
};
export type CodeTask = Extract<Task, TaskInput>;
export type Scenario = 'success' | 'failure' | 'cancel';
export type Phase = 'prepare' | 'agent' | 'test' | 'review' | 'complete';
export type RunState = 'running' | 'waiting_review' | 'completed' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export type ExecutionTerminal = 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export interface ReviewRequest {request_id:string; decision:'accept'|'reject'|'revise'; package_id:string; package_sha256:string; note:string}
export interface Artifact {id:string; run_id:string; type:string; content_location:string; sha256:string; size:number; sealed_at:string}
export interface ReviewDecision {run_id:string; request_id:string; decision:ReviewRequest['decision']; change_package_artifact_id:string; change_package_sha256:string; note:string; decided_at:string}
export interface ResourceCheck {operation_id:string; package_sha256:string; checked_at:string; resource_state:'safe'|'unknown'; drift:'clear'|'detected'|'unavailable'; replay:{base_revision:string;result_tree_hash:string}|null; reason:string}
export interface ReviewContext {
  actions: ('accept' | 'reject' | 'download' | 'cleanup')[];
  package:Artifact|null; decision:ReviewDecision|null; artifacts:Array<{artifact:Artifact;status:'healthy'|'missing'|'corrupt'}>;
  blockers:string[]; diff:string|null; last_check:ResourceCheck|null;
  delivery_integrity:{value:'healthy'|'missing'|'corrupt';reasonCodes:string[];checkedAt:string}|null;
}
export interface DirectoryListing {
  roots: string[];
  path: string;
  parent: string | null;
  entries: {name: string; path: string}[];
  limited: boolean;
}
export interface StartInput { execution_mode: 'mock'; scenario: Scenario; request_id: string }
export interface VerificationSelection { verify: boolean; expected_task_revision?: number }
export interface FrozenVerification {
  verification_invocation_v0: {
    execution: { mode: 'argv'; program: string; argv: string[] } | { mode: 'shell'; shell_path: string; shell_argv_prefix: string[]; command: string; command_encoding: 'utf-8' };
    cwd_binding: 'assigned_workspace'; env: { inheritance_policy: 'allowlist'; inherit_names: string[]; overrides: Record<string, string>; unset: string[] };
    timeout_ms: number; output: { stdout: 'separate ordered frames'; stderr: 'separate ordered frames' }; cancel: 'runner_owned_process_containment';
  };
  program_sha256: string; requested_command: string;
}
export type ExecutionStage = 'agent' | 'capture-before' | 'verification' | 'capture-after';
export interface CapturedVersion {
  baseRevision: string; headRevision:string; objectFormat: string; resultTreeHash: string; manifestSha256: string;
  entries: Array<{op: 'delete' | 'upsert'; path: string; mode?: string; size?: number; sha256?: string}>;
  diff: string; ignoredPolicy: string;
}
export interface VerificationResult {
  outcome: 'passed' | 'failed' | 'error' | 'timeout' | 'cancelled' | 'interrupted';
  exit_code: number | null; version_match: 'match' | 'changed' | 'unknown'; reason: string;
}
export interface RunEvidence {
  stages: Array<{stage: ExecutionStage; facts: Record<string, unknown>}>;
  captures: Array<{point: 'before' | 'after'; version: CapturedVersion}>;
  output: Array<{sequence: number; stage: ExecutionStage; stream: 'stdout' | 'stderr'; text: string}>;
  verification: VerificationResult | null;
}
export interface RealSnapshot {
  profile_id: string; model: string; base_revision: string; repository_identity: string;
  source_path: string; workspace_path: string; receipt_path: string; runtime_id: string; spawn_nonce: string; timeout_ms: number;
  executable?: string; driver_program?: string; codex_version?: string; argv?: string[]; environment_names?: string[];
  helper_revision?: string;
  review_identity?: string;
}
export type CodeRun = Run<CodeTask> & { driverName?: string | null };
export interface Run<T extends Task = Task> {
  id: string; task_id: string; execution_mode: 'mock' | 'real'; scenario: Scenario;
  state: RunState; phase: Phase; created_at: string; finished_at: string | null;
  terminal_reason: string | null;
  input_snapshot: { snapshot_version: 1; execution_mode: 'mock' | 'real'; scenario: Scenario; task: T; execution?: RealSnapshot; verification?: FrozenVerification; verification_selection?: VerificationSelection };
}
export interface RunLog {
  run_id: string; sequence: number; execution_mode: 'mock' | 'real'; created_at: string; message: string;
}
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string,
    public fields?: Record<string, string>, public active_run_id?: string) { super(message); }
}
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
function rejectUnknown(value: Record<string, unknown>, allowed: string[], errors: Record<string, string>) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) errors[key] = '不支持的字段';
}
export function parseTaskInput(value: unknown): TaskInput {
  const v = object(value); const errors: Record<string, string> = Object.create(null);
  rejectUnknown(v, ['goal', 'definition_of_done', 'repository_path', 'verification_draft', 'workspace_mode'], errors);
  const placement = v.workspace_mode;
  if (placement !== undefined && placement !== 'local' && placement !== 'worktree')
    errors.workspace_mode = '请选择 Local 或 Worktree';
  const text = (raw: unknown, key: string, max: number): string => {
    if (typeof raw !== 'string' || !raw.trim() || raw.length > max || raw.includes('\0')) {
      errors[key] = `必填文本，最多 ${max} 字符，不能包含 NUL`; return '';
    }
    return raw.trim();
  };
  const goal = text(v.goal, 'goal', 4000);
  const repository_path = text(v.repository_path, 'repository_path', 2048);
  if (repository_path && (!/^(\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(repository_path)
    || /[\r\n]/.test(repository_path))) errors.repository_path = '请输入本地绝对路径；本切片不检查路径是否存在';
  if (placement !== undefined || (!('definition_of_done' in v) && !('verification_draft' in v))) {
    rejectUnknown(v, ['goal', 'repository_path', 'workspace_mode'], errors);
    if (Object.keys(errors).length) throw new ApiError(400, 'INVALID_INPUT', '请修正工作要求或目录', errors);
    return {goal, repository_path, ...(placement === 'local' || placement === 'worktree' ? {workspace_mode: placement} : {})};
  }
  const definition_of_done: string[] = [];
  if (!Array.isArray(v.definition_of_done) || v.definition_of_done.length < 1 || v.definition_of_done.length > 20) {
    errors.definition_of_done = '至少一条、最多 20 条 DoD';
  } else {
    v.definition_of_done.forEach(item => definition_of_done.push(text(item, 'definition_of_done', 2000)));
  }
  const draft = object(v.verification_draft);
  const nested: Record<string, string> = Object.create(null);
  rejectUnknown(draft, ['command', 'timeout_seconds'], nested);
  for (const [key, error] of Object.entries(nested)) errors[`verification_draft.${key}`] = error;
  const command = draft.command === '' ? '' : text(draft.command, 'verification_draft.command', 8000);
  const timeout = draft.timeout_seconds;
  if (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 1 || timeout > 3600) {
    errors['verification_draft.timeout_seconds'] = '草稿超时应为 1–3600 的整数秒';
  }
  if (Object.keys(errors).length) throw new ApiError(400, 'INVALID_INPUT', '请修正必填输入或不支持的字段', errors);
  return { goal, definition_of_done, repository_path, verification_draft: { command, timeout_seconds: timeout as number } };
}
export function parseTaskCreation(value: unknown) {
  const { request_id: requestId, ...fields } = object(value);
  if (requestId !== undefined && (typeof requestId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(requestId))) {
    throw new ApiError(400, 'INVALID_INPUT', '请检查新建工作的请求编号');
  }
  return { requestId, input: parseTaskInput(fields) };
}
export function parseStartInput(value: unknown): StartInput {
  const v = object(value); const errors: Record<string, string> = Object.create(null);
  if (v.execution_mode !== 'mock') throw new ApiError(403, 'CAPABILITY_DISABLED', '真实执行未开放；execution_mode 必须为 mock');
  rejectUnknown(v, ['execution_mode', 'scenario', 'request_id'], errors);
  if (typeof v.scenario !== 'string' || !['success', 'failure', 'cancel'].includes(v.scenario)) errors.scenario = '请选择确定性模拟场景';
  if (typeof v.request_id !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(v.request_id)) errors.request_id = '需要 8–100 位幂等请求 ID';
  if (Object.keys(errors).length) throw new ApiError(400, 'INVALID_INPUT', '模拟运行输入不合法', errors);
  return v as unknown as StartInput;
}
export function parseReviewRequest(value:unknown):ReviewRequest {
  const v=object(value), errors:Record<string,string>={};
  rejectUnknown(v,['request_id','decision','package_id','package_sha256','note'],errors);
  if(typeof v.request_id!=='string'||!/^[A-Za-z0-9_-]{8,100}$/.test(v.request_id))errors.request_id='需要 8–100 位幂等请求 ID';
  if(v.decision!=='accept'&&v.decision!=='reject')errors.decision='请选择接受或拒绝';
  if(typeof v.package_id!=='string'||!/^[A-Za-z0-9._-]{1,150}$/.test(v.package_id))errors.package_id='需要封存包 ID';
  if(typeof v.package_sha256!=='string'||!/^[a-f0-9]{64}$/.test(v.package_sha256))errors.package_sha256='需要封存包 SHA256';
  if(v.note!==undefined&&(typeof v.note!=='string'||v.note.length>4000||v.note.includes('\0')))errors.note='备注最多 4000 字符';
  if(Object.keys(errors).length)throw new ApiError(400,'INVALID_INPUT','审核输入不合法',errors);
  return {...v,note:typeof v.note==='string'?v.note.trim():''} as unknown as ReviewRequest;
}
