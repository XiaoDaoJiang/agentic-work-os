import { randomUUID } from 'node:crypto';
import { ApiError, type Run, type Task } from './contracts.js';
import type { Store } from './store.js';
import {
  isTextSource,
  type TextReceipt,
  type TextSource,
  type PracticeRating,
  type WorkAction,
  type WorkContext,
  type WorkResult,
} from './work-contract.js';
import { textProof } from './work-output.js';

export interface WorkRequest {
  request_id: string;
  operation_id: string;
  task_id: string;
  action: WorkAction | 'create';
  target_run_id: string | null;
  input_json: string;
  parentRunId?: string | null;
  completed_at: string | null;
}

export type WorkTask = Task & { work: WorkContext; archivedAt: string | null; changedAt: string | null };
export type WorkRun = Run & {
  rating: PracticeRating | null;
  decision: 'accept' | 'reject' | 'revise' | null;
  decidedPackageId: string | null;
  decidedHash: string | null;
};
export type WorkRunSummary = Pick<
  WorkRun,
  'task_id' | 'id' | 'state' | 'execution_mode' | 'decision' | 'created_at' | 'finished_at'
> & { profileId: string | null };

const workTasks = `
  SELECT t.*,
    (SELECT CASE action WHEN 'archive' THEN completed_at END FROM work_requests
      WHERE task_id=t.id AND action IN ('archive','restore') AND completed_at IS NOT NULL
      ORDER BY rowid DESC LIMIT 1) AS archivedAt,
    (SELECT MAX(completed_at) FROM work_requests WHERE task_id=t.id AND action!='download') AS changedAt
  FROM tasks t WHERE json_type(t.input_json, '$.work')='object'`;

const decision = `
  CASE r.execution_mode
    WHEN 'real' THEN d.decision
    ELSE (SELECT CASE WHEN cmd.action='revise' AND cmd.retain_prior=0 THEN 'reject' ELSE cmd.action END
      FROM work_requests AS cmd
      WHERE target_run_id=r.id AND action IN ('accept','reject','revise')
      AND (completed_at IS NOT NULL OR (action='revise' AND EXISTS (SELECT 1 FROM runs WHERE request_id=cmd.operation_id)))
      ORDER BY cmd.rowid LIMIT 1)
  END AS decision`;
const runsWithDecisions = 'FROM runs r LEFT JOIN review_decisions d ON d.run_id=r.id';

export class WorkStore {
  constructor(private readonly store: Store) {}

  goals() {
    return this.store.db
      .prepare(`
      SELECT id, json_extract(input_json, '$.goal') AS goal
      FROM tasks WHERE json_type(input_json, '$.work')='object'
      AND EXISTS(SELECT 1 FROM runs WHERE task_id=tasks.id)
    `)
      .iterate();
  }

  revisions() {
    return this.store.db
      .prepare(`
        SELECT r.task_id, r.id, 1 + row_number() OVER (PARTITION BY r.task_id ORDER BY r.rowid) AS version,
          json_extract(r.input_snapshot, '$.task.work.instruction') AS instruction
        FROM runs r JOIN work_requests w ON w.operation_id=r.request_id
        WHERE w.action='revise' AND w.task_id=r.task_id ORDER BY r.rowid DESC
      `)
      .iterate();
  }

  submission(run: WorkRun) {
    return this.store.db
      .prepare(`SELECT w.request_id FROM runs r JOIN work_requests w
        ON w.task_id=r.task_id AND w.operation_id=r.request_id
        WHERE r.task_id=? AND r.id=? AND w.action IN ('create','revise')`)
      .get(run.task_id, run.id)?.request_id as string | undefined;
  }

  textSubmission(requestId: string) {
    return this.store.db
      .prepare(`SELECT w.task_id AS workId, r.id AS attemptId, COALESCE(o.project, '') AS project,
        CASE WHEN w.action='create' AND json_type(w.input_json,'$.textSource')='object'
          THEN json_extract(w.input_json,'$.textSource') END AS source
        FROM work_requests w LEFT JOIN runs r ON r.request_id=w.operation_id AND r.task_id=w.task_id
        LEFT JOIN work_organization o ON o.work_id=w.task_id WHERE w.request_id=?`)
      .get(requestId) as
      | { workId: string; attemptId: string | null; project: string; source: string | null }
      | undefined;
  }

  textSource(run: Run) {
    const value = this.store.db
      .prepare(`SELECT json_extract(w.input_json, '$.textSource') AS source
      FROM work_requests w JOIN runs r ON r.request_id=w.operation_id AND r.task_id=w.task_id
      WHERE r.id=? AND w.action='create' AND json_type(w.input_json,'$.textSource')='object'`)
      .get(run.id)?.source;
    if (typeof value !== 'string') return;
    const source: unknown = JSON.parse(value);
    if (isTextSource(source)) return source;
  }

  hasTextResult(run: WorkRun) {
    if (run.execution_mode === 'mock')
      return !!this.store.db
        .prepare(`SELECT 1 FROM runs r JOIN work_requests w ON r.request_id=w.operation_id
        WHERE r.id=? AND w.demo_result_json IS NOT NULL`)
        .get(run.id);
    return !!this.store.db
      .prepare(`SELECT 1 FROM artifacts a JOIN verification_results v ON v.run_id=a.run_id
      WHERE a.run_id=? AND a.type='change_package' AND a.id=? AND a.sha256=?
      AND json_extract(v.result_json, '$.version_match')='match'`)
      .get(run.id, run.decidedPackageId, run.decidedHash);
  }

  confirmText(run: Run, proof: string) {
    const source = this.textSource(run);
    const channel = run.input_snapshot.execution?.runtime_id;
    if (!source || !channel || proof !== textProof(channel, source.sha256)) return;
    this.store.db
      .prepare(`INSERT INTO events(run_id,sequence,type,payload_json)
      SELECT ?,COALESCE(MAX(sequence),0)+1,'material.received',? FROM events WHERE run_id=?
      HAVING count(*) FILTER (WHERE type='material.received')=0`)
      .run(run.id, JSON.stringify({ attemptId: run.id, proof, at: new Date().toISOString() }), run.id);
  }

  textDelivery(
    run: WorkRun,
    source: TextSource,
  ):
    | { delivery: 'not_provided' | 'unknown'; textReceipt?: never }
    | { delivery: 'provided'; textReceipt: TextReceipt } {
    if (
      run.execution_mode === 'mock' ||
      run.terminal_reason === 'text_source_unavailable' ||
      run.terminal_reason === 'preparation_resources_unknown'
    )
      return { delivery: 'not_provided' };
    const channel = run.input_snapshot.execution?.runtime_id;
    const received =
      channel &&
      this.store.db
        .prepare(`SELECT sequence, json_extract(payload_json,'$.at') AS at
      FROM events WHERE run_id=? AND type='material.received'
      AND json_extract(payload_json,'$.attemptId')=? AND json_extract(payload_json,'$.proof')=?
      ORDER BY sequence LIMIT 1`)
        .get(run.id, run.id, textProof(channel, source.sha256));
    if (!received) return { delivery: 'unknown' };
    const { sequence, at } = received;
    return {
      delivery: 'provided',
      textReceipt: {
        id: run.id + '_material_' + sequence,
        kind: 'material.received',
        at: typeof at === 'string' && new Date(at).toJSON() === at ? at : null,
      },
    };
  }

  handoffTimes(run: WorkRun) {
    if (run.execution_mode === 'mock') {
      const row = this.store.db
        .prepare(`SELECT completed_at AS at FROM work_requests
        WHERE target_run_id=? AND action IN ('accept','reject','revise') AND completed_at IS NOT NULL
        ORDER BY rowid LIMIT 1`)
        .get(run.id);
      return { decidedAt: row?.at as string | undefined };
    }
    const events = this.store.db
      .prepare(`SELECT e.type,e.sequence,a.sealed_at,d.decided_at,e.payload_json
      FROM events e LEFT JOIN artifacts a ON e.type='review.ready' AND a.run_id=e.run_id
        AND a.id=json_extract(e.payload_json,'$.package_id') AND a.sha256=json_extract(e.payload_json,'$.package_sha256')
      LEFT JOIN review_decisions d ON d.run_id=e.run_id AND e.type='review.decided'
      WHERE e.run_id=? AND e.type IN ('review.ready','review.decided','interaction.opened','interaction.closed') ORDER BY sequence`)
      .all(run.id);
    const sealed = events.find((e) => e.type === 'review.ready');
    const decision = events.find((e) => e.type === 'review.decided');
    const facts = this.store.getExecutionFacts(run.id) as { resource_state?: string } | null;
    return {
      interactions: events
        .filter((e) => e.type === 'interaction.opened' || e.type === 'interaction.closed')
        .map((e) => ({
          sequence: Number(e.sequence),
          opened: e.type === 'interaction.opened',
          fact: JSON.parse(String(e.payload_json)) as {
            id: string;
            at: string;
            kind: 'question' | 'permission';
            blocking: boolean;
            outcome?: 'answered' | 'denied' | 'expired' | 'withdrawn';
          },
        })),
      readyAt: sealed ? (JSON.parse(String(sealed.payload_json)).at as string | undefined) : undefined,
      sealedAt: sealed?.sealed_at as string | undefined,
      decidedAt: decision?.decided_at as string | undefined,
      sealedOrder: Number(sealed?.sequence),
      decisionOrder: Number(decision?.sequence),
      released: facts?.resource_state === 'safe',
    };
  }

  materials(taskId: string, operationId: string): WorkResult['outputs'] {
    const row = this.store.db
      .prepare('SELECT input_json FROM work_requests WHERE task_id=? AND operation_id=?')
      .get(taskId, operationId);
    return row ? (JSON.parse(String(row.input_json)).materials ?? []) : [];
  }

  request(id: string): WorkRequest | undefined {
    const row = this.store.db.prepare('SELECT * FROM work_requests WHERE request_id=?').get(id) as unknown as
      | WorkRequest
      | undefined;
    if (row?.action !== 'revise') return row;
    const { parentRunId, ...submitted } = JSON.parse(row.input_json);
    return { ...row, parentRunId, input_json: JSON.stringify(submitted) };
  }

  addRequest(
    id: string,
    taskId: string,
    action: WorkRequest['action'],
    targetRunId: string | null,
    input: string,
  ) {
    return this.store.db
      .prepare(`INSERT INTO work_requests(request_id, operation_id, task_id, action, target_run_id, input_json, retain_prior)
      VALUES (?,?,?,?,?,?,?) RETURNING *`)
      .get(
        id,
        randomUUID(),
        taskId,
        action,
        targetRunId,
        input,
        Number(action === 'revise'),
      ) as unknown as WorkRequest;
  }

  create(
    id: string,
    work: WorkContext,
    input: string,
    directories: string[] = [],
    project = work.practice?.project ?? '',
  ) {
    const taskId = 'work_' + randomUUID();
    return this.store.transaction(() => {
      this.store.insertTask(taskId, { goal: work.instruction, work });
      if (project || directories.length)
        this.store.db
          .prepare("INSERT INTO work_organization VALUES (?,NULL,?,'[]',?,1)")
          .run(taskId, project, JSON.stringify(directories));
      return this.addRequest(id, taskId, 'create', null, input);
    });
  }

  revise(task: Task, work: WorkContext) {
    const input = { goal: task.goal, work };
    const result = this.store.db
      .prepare('UPDATE tasks SET revision=revision+1,input_json=?,updated_at=? WHERE id=? AND revision=?')
      .run(JSON.stringify(input), new Date().toISOString(), task.id, task.revision);
    if (!result.changes) throw new ApiError(409, 'TASK_CHANGED', '工作要求已变化，请刷新后继续');
    return this.store.getTask(task.id);
  }

  replayRun(request: WorkRequest) {
    const row = this.store.db
      .prepare('SELECT id FROM runs WHERE task_id=? AND request_id=?')
      .get(request.task_id, request.operation_id);
    if (!row) return null;
    if (!request.completed_at) this.complete(request);
    return String(row.id);
  }

  tasks(taskId?: string): WorkTask[] {
    const rows =
      taskId === undefined
        ? this.store.db.prepare(workTasks).all()
        : this.store.db.prepare(`${workTasks} AND t.id=?`).all(taskId);
    return rows.map((row) => this.store.task(row) as WorkTask);
  }

  runs(taskId: string): WorkRun[] {
    return this.store.db
      .prepare(`SELECT r.*, ${decision}, d.change_package_artifact_id AS decidedPackageId,
        d.change_package_sha256 AS decidedHash, f.rating ${runsWithDecisions}
        LEFT JOIN work_practice_feedback f ON f.run_id=r.id WHERE r.task_id=? ORDER BY r.rowid`)
      .all(taskId)
      .map((row) => this.store.run(row) as WorkRun);
  }

  latestByTask() {
    const rows = this.store.db
      .prepare(`
      SELECT r.task_id, r.id, r.state, r.execution_mode, r.created_at, r.finished_at, ${decision},
        json_extract(r.input_snapshot, '$.execution.profile_id') AS profileId
      ${runsWithDecisions} WHERE r.rowid IN (SELECT MAX(rowid) FROM runs GROUP BY task_id)
      AND EXISTS (SELECT 1 FROM work_requests WHERE task_id=r.task_id)`)
      .all() as WorkRunSummary[];
    return new Map(rows.map((run) => [run.task_id, run]));
  }

  complete(request: WorkRequest, demo?: WorkResult) {
    this.store.db
      .prepare(
        'UPDATE work_requests SET completed_at=?,demo_result_json=? WHERE request_id=? AND completed_at IS NULL',
      )
      .run(new Date().toISOString(), demo ? JSON.stringify(demo) : null, request.request_id);
  }

  demoResult(runId: string): WorkResult | null {
    const row = this.store.db
      .prepare(`SELECT w.demo_result_json FROM runs r
      JOIN work_requests w ON w.operation_id=r.request_id WHERE r.id=?`)
      .get(runId);
    return row?.demo_result_json ? JSON.parse(String(row.demo_result_json)) : null;
  }

  cleaned(runId: string) {
    return Boolean(
      this.store.db
        .prepare(
          "SELECT 1 FROM work_requests WHERE target_run_id=? AND action='cleanup' AND completed_at IS NOT NULL",
        )
        .get(runId),
    );
  }
}
