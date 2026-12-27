import { randomUUID } from 'node:crypto';
import { ApiError } from './contracts.js';
import type { Store } from './store.js';
import { practiceLimit, type PracticeList, type WorkMode, type WorkPractice } from './work-contract.js';
import type { WorkOrganization } from './work-organization.js';

type Row = { id: string; sourceWorkId: string; sourceRunId: string; project: string; text: string };
type Source = Pick<WorkPractice, 'mode' | 'title' | 'version'>;
const active = `SELECT p.id, r.task_id AS sourceWorkId, p.source_run_id AS sourceRunId, p.project,p.text
 FROM work_practices p JOIN runs r ON p.source_run_id=r.id
 LEFT JOIN work_organization o ON o.work_id=r.task_id
 WHERE p.disabled_at IS NULL AND p.project=COALESCE(o.project,'')`;
const invalid = () => new ApiError(400, 'INVALID_INPUT', '请检查做法和来源版本。');
const unavailable = () =>
  new ApiError(409, 'PRACTICE_UNAVAILABLE', '这条做法已停用或当前不可用，请移除后再试。');

function available(row: Row, mode: WorkMode, source: Source | undefined): WorkPractice | undefined {
  if (source?.mode === mode) return { ...row, ...source };
}

export class WorkPractices {
  constructor(
    private readonly store: Store,
    private readonly organization: Pick<WorkOrganization, 'project'>,
    private readonly source: (id: string, runId: string) => Source | undefined,
  ) {}

  list(workId: string): PracticeList {
    const project = this.organization.project(workId);
    const mode = this.store.getTask(workId).work!.mode;
    const rows = this.store.db
      .prepare(active + " AND p.project=? AND (p.project!='' OR r.task_id=?) ORDER BY p.rowid DESC")
      .all(project, workId) as unknown as Row[];
    const choices: WorkPractice[] = [];
    const sources = new Map<string, Source | undefined>();
    for (const row of rows) {
      const id = row.sourceRunId;
      if (!sources.has(id)) sources.set(id, this.source(row.sourceWorkId, id));
      const practice = available(row, mode, sources.get(id));
      if (practice) choices.push(practice);
    }
    return { project, choices };
  }

  resolve(practiceId: string, mode: WorkMode, targetId?: string) {
    const row = this.store.db.prepare(active + ' AND p.id=?').get(practiceId) as unknown as Row | undefined;
    if (!row) throw unavailable();
    if (
      row.project
        ? targetId && this.organization.project(targetId) !== row.project
        : targetId !== row.sourceWorkId
    )
      throw unavailable();
    const practice = available(row, mode, this.source(row.sourceWorkId, row.sourceRunId));
    if (!practice) throw unavailable();
    return practice;
  }

  update(workId: string, raw: unknown) {
    if (!raw || typeof raw !== 'object') throw invalid();
    const data = raw as Record<string, unknown>;
    const { action, runId, text, practiceId, rating } = data;
    const db = this.store.db;
    const project = this.organization.project(workId);
    if (action === 'save') {
      if (
        Object.keys(data).length !== 3 ||
        typeof runId !== 'string' ||
        typeof text !== 'string' ||
        !text.trim() ||
        text.length > practiceLimit ||
        text.includes('\0')
      )
        throw invalid();
      if (!this.source(workId, runId)) throw unavailable();
      const old = db
        .prepare('SELECT disabled_at FROM work_practices WHERE source_run_id=? AND project=? AND text=?')
        .get(runId, project, text.trim());
      if (old?.disabled_at) throw unavailable();
      if (!old)
        db.prepare('INSERT INTO work_practices VALUES (?,?,?,?,NULL)').run(
          randomUUID(),
          runId,
          project,
          text.trim(),
        );
    } else if (action === 'disable') {
      if (Object.keys(data).length !== 2 || typeof practiceId !== 'string') throw invalid();
      const update = db
        .prepare(
          'UPDATE work_practices SET disabled_at=COALESCE(disabled_at,?) WHERE id=? AND source_run_id IN (SELECT id FROM runs WHERE task_id=?)',
        )
        .run(new Date().toISOString(), practiceId, workId);
      if (!update.changes) throw unavailable();
    } else if (action === 'rate') {
      if (
        Object.keys(data).length !== 3 ||
        typeof runId !== 'string' ||
        (rating !== 'helpful' && rating !== 'neutral' && rating !== 'harmful')
      )
        throw invalid();
      const run = this.store.getRun(runId);
      const used = run.input_snapshot.task.work?.practice;
      if (run.task_id !== workId || run.state === 'running' || !used) throw unavailable();
      this.store.transaction(() => {
        db.prepare(
          'INSERT INTO work_practice_feedback VALUES (?,?) ON CONFLICT(run_id) DO UPDATE SET rating=excluded.rating',
        ).run(runId, rating);
        if (rating === 'harmful')
          db.prepare('UPDATE work_practices SET disabled_at=? WHERE id=? AND disabled_at IS NULL').run(
            new Date().toISOString(),
            used.id,
          );
      });
    } else throw invalid();
    return this.list(workId);
  }
}
