import { randomUUID } from 'node:crypto';
import { ApiError, type Run, type Task, type TaskInput } from './contracts.js';
import type { Store } from './store.js';
import type { WorkAction, WorkContext, WorkResult } from './work-contract.js';

export interface WorkRequest {
  request_id: string;
  operation_id: string;
  task_id: string;
  action: WorkAction | 'create';
  target_run_id: string | null;
  input_json: string;
  completed_at: string | null;
}

export class WorkStore {
  constructor(private readonly store: Store) {}

  request(id: string) {
    return this.store.db.prepare('SELECT * FROM work_requests WHERE request_id=?').get(id) as unknown as WorkRequest | undefined;
  }

  addRequest(id: string, taskId: string, action: WorkRequest['action'], targetRunId: string | null, input: string) {
    const operationId = randomUUID();
    this.store.db.prepare('INSERT INTO work_requests(request_id, operation_id, task_id, action, target_run_id, input_json) VALUES (?,?,?,?,?,?)')
      .run(id, operationId, taskId, action, targetRunId, input);
    return this.request(id)!;
  }

  create(id: string, taskInput: TaskInput & {work: WorkContext}, input: string) {
    const taskId = 'work_' + randomUUID();
    const at = new Date().toISOString();
    this.store.db.exec('BEGIN IMMEDIATE');
    try {
      this.store.db.prepare("INSERT INTO tasks VALUES (?,1,'mock','ready',?,?,?)")
        .run(taskId, JSON.stringify(taskInput), at, at);
      const request = this.addRequest(id, taskId, 'create', null, input);
      this.store.db.exec('COMMIT');
      return request;
    } catch (error) {
      this.store.db.exec('ROLLBACK');
      throw error;
    }
  }

  revise(task: Task, work: WorkContext) {
    const { goal, definition_of_done, repository_path, verification_draft } = task;
    const input = {goal, definition_of_done, repository_path, verification_draft, work};
    const result = this.store.db.prepare('UPDATE tasks SET revision=revision+1,input_json=?,updated_at=? WHERE id=? AND revision=?')
      .run(JSON.stringify(input), new Date().toISOString(), task.id, task.revision);
    if (!result.changes) throw new ApiError(409, 'TASK_CHANGED', '工作要求已变化，请刷新后继续');
    return this.store.getTask(task.id);
  }

  runFor(request: WorkRequest): Run | null {
    const row = this.store.db.prepare('SELECT id FROM runs WHERE task_id=? AND request_id=?').get(request.task_id, request.operation_id);
    return row ? this.store.getRun(String(row.id)) : null;
  }

  runs(taskId: string) {
    return this.store.db.prepare('SELECT id FROM runs WHERE task_id=? ORDER BY rowid').all(taskId)
      .map(row => this.store.getRun(String(row.id)));
  }

  latest(taskId: string) {
    const row = this.store.db.prepare('SELECT id FROM runs WHERE task_id=? ORDER BY rowid DESC LIMIT 1').get(taskId);
    return row && this.store.getRun(String(row.id));
  }

  complete(request: WorkRequest, demo?: WorkResult) {
    this.store.db.prepare('UPDATE work_requests SET completed_at=?,demo_result_json=? WHERE request_id=? AND completed_at IS NULL')
      .run(new Date().toISOString(), demo ? JSON.stringify(demo) : null, request.request_id);
  }

  demoResult(runId: string): WorkResult | null {
    const row = this.store.db.prepare(`SELECT w.demo_result_json FROM runs r
      JOIN work_requests w ON w.operation_id=r.request_id WHERE r.id=?`).get(runId);
    return row?.demo_result_json ? JSON.parse(String(row.demo_result_json)) : null;
  }

  archive(taskId: string) {
    const row = this.store.db.prepare(`SELECT action, completed_at FROM work_requests
      WHERE task_id=? AND action IN ('archive','restore') AND completed_at IS NOT NULL ORDER BY rowid DESC LIMIT 1`).get(taskId);
    return row?.action === 'archive' ? String(row.completed_at) : null;
  }

  changedAt(taskId: string) {
    const row = this.store.db.prepare("SELECT MAX(completed_at) AS at FROM work_requests WHERE task_id=? AND action!='download'").get(taskId);
    return row?.at ? String(row.at) : '';
  }

  demoDecision(runId: string): 'accepted' | 'rejected' | null {
    const row = this.store.db.prepare(`SELECT action FROM work_requests AS cmd
      WHERE target_run_id=? AND action IN ('accept','reject','revise')
      AND (completed_at IS NOT NULL OR (action='revise' AND EXISTS (SELECT 1 FROM runs WHERE request_id=cmd.operation_id)))
      ORDER BY cmd.rowid LIMIT 1`).get(runId);
    return row ? row.action === 'accept' ? 'accepted' : 'rejected' : null;
  }

  cleaned(runId: string) {
    return Boolean(this.store.db.prepare("SELECT 1 FROM work_requests WHERE target_run_id=? AND action='cleanup' AND completed_at IS NOT NULL").get(runId));
  }
}
