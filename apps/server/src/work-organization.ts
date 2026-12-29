import { ApiError } from './contracts.js';
import type { Store } from './store.js';
import type { WorkService } from './work-service.js';
import type { WorkOrganizationData, WorkOrganizationDetail, WorkReference } from './work-contract.js';

const invalid = () => new ApiError(400, 'INVALID_INPUT', '请核对工作归属、目录和标签。');
const conflict = (message: string) => new ApiError(409, 'ORGANIZATION_CONFLICT', message);
const normalize = (name: string) => name.normalize().toLowerCase();
const folder = (name: string) => normalize(name).replaceAll('\\', '/').replace(/\/+$/, '') || '/';
function entries(raw: unknown, directory = false) {
  if (!Array.isArray(raw)) throw invalid();
  const values = new Map<string, string>();
  for (const value of raw) {
    if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw invalid();
    const text = value.trim();
    const key = directory ? folder(text) : normalize(text);
    if (!values.has(key)) values.set(key, text);
  }
  return [...values.values()];
}

export function workDirectories(raw: unknown) {
  return entries(raw, true);
}

function parse(raw: unknown) {
  if (!raw || typeof raw !== 'object') throw invalid();
  const v = raw as Record<string, unknown>;
  if (typeof v.revision !== 'number' || !Number.isSafeInteger(v.revision) || v.revision < 0) throw invalid();
  const revision = v.revision;
  if ('add' in v || 'remove' in v) {
    if ('add' in v && 'remove' in v) throw invalid();
    const item = v.add ?? v.remove;
    if (
      !item ||
      typeof item !== 'object' ||
      !('workId' in item) ||
      !('attemptId' in item) ||
      typeof item.workId !== 'string' ||
      typeof item.attemptId !== 'string'
    )
      throw invalid();
    return {
      revision,
      reference: { workId: item.workId, attemptId: item.attemptId },
      add: 'add' in v,
      allowCrossProject: v.allowCrossProject === true,
    };
  }
  if (
    typeof v.project !== 'string' ||
    v.project.includes('\0') ||
    (v.parentId !== null && typeof v.parentId !== 'string')
  )
    throw invalid();
  return {
    revision,
    data: {
      parentId: v.parentId,
      project: v.project.trim(),
      tags: entries(v.tags),
      directories: workDirectories(v.directories),
    },
  };
}

type Row = {
  work_id: string;
  parent_id: string | null;
  project: string;
  tags_json: string;
  directories_json: string;
  revision: number;
};
const organization = (row: Row): WorkOrganizationData => ({
  workId: row.work_id,
  parentId: row.parent_id,
  project: row.project,
  tags: JSON.parse(row.tags_json),
  directories: JSON.parse(row.directories_json),
  revision: row.revision,
});

export class WorkOrganization {
  constructor(
    private readonly store: Store,
    private readonly works: Pick<WorkService, 'detail'>,
  ) {}
  private get db() {
    return this.store.db;
  }
  list() {
    const rows = this.db
      .prepare(
        'SELECT * FROM work_organization o WHERE EXISTS (SELECT 1 FROM runs r WHERE r.task_id=o.work_id)',
      )
      .all() as unknown as Row[];
    return rows.map(organization);
  }
  get(workId: string): WorkOrganizationData {
    if (
      !this.store.getTask(workId).work ||
      !this.db.prepare('SELECT 1 FROM runs WHERE task_id=? LIMIT 1').get(workId)
    )
      throw new ApiError(404, 'NOT_FOUND', '找不到这项工作。');
    const row = this.db.prepare('SELECT * FROM work_organization WHERE work_id=?').get(workId) as unknown as
      | Row
      | undefined;
    return row
      ? organization(row)
      : { workId, parentId: null, project: '', tags: [], directories: [], revision: 0 };
  }
  project(id: string) {
    return this.get(id).project;
  }
  candidates(directory: string, allowedIds: ReadonlySet<string>) {
    const key = folder(directory);
    return this.list()
      .filter((w) => allowedIds.has(w.workId) && w.directories.some((d) => folder(d) === key))
      .map((w) => w.workId);
  }
  private async readable(workId: string, attemptId: string) {
    if (!attemptId) return;
    try {
      const detail = await this.works.detail(workId, attemptId);
      if (!detail.result || !detail.actions.includes('download') || detail.current.id !== attemptId) return;
      return detail.history.findIndex((item) => item.id === attemptId) + 1;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return;
      throw err;
    }
  }
  private async edges(id: string, incoming: boolean) {
    const column = incoming ? 'to_work_id' : 'from_work_id';
    const rows = this.db
      .prepare(`SELECT r.*,COALESCE(src.project,'') AS src,COALESCE(dst.project,'') AS dst
        FROM work_references r
        LEFT JOIN work_organization src ON src.work_id=r.from_work_id
        LEFT JOIN work_organization dst ON dst.work_id=r.to_work_id
        WHERE r.${column}=?`)
      .all(id);
    const result: WorkReference[] = [];
    const versions = new Map<string, number | undefined>();
    for (const row of rows) {
      const from = String(row.from_work_id),
        to = String(row.to_work_id),
        attemptId = String(row.to_run_id);
      if (row.src !== row.from_project || row.dst !== row.to_project) continue;
      if (!versions.has(attemptId)) versions.set(attemptId, await this.readable(to, attemptId));
      const version = versions.get(attemptId);
      if (version) result.push({ workId: incoming ? from : to, attemptId, version });
    }
    return { result, unavailable: rows.length - result.length };
  }
  async references(id: string) {
    return (await this.edges(id, false)).result;
  }
  async inspect(id: string): Promise<WorkOrganizationDetail> {
    const current = this.get(id);
    const { result: references, unavailable } = await this.edges(id, false);
    return { ...current, references, backlinks: (await this.edges(id, true)).result, unavailable };
  }
  private validate(id: string, parentId: string | null, project: string) {
    if (parentId !== null) {
      if (this.project(parentId) !== project) throw conflict('上级与当前工作需要在同一项目。');
      const cycle = this.db
        .prepare(`WITH RECURSIVE parents(id) AS (
    SELECT ? UNION SELECT parent_id FROM work_organization JOIN parents ON work_id=parents.id
   ) SELECT 1 FROM parents WHERE id=?`)
        .get(parentId, id);
      if (cycle) throw conflict('不能把工作移到自己或下级工作里。');
    }
    if (this.db.prepare('SELECT 1 FROM work_organization WHERE parent_id=? AND project!=?').get(id, project))
      throw conflict('请先移出下级工作，再切换项目。');
  }
  private revokeProjectLinks(id: string) {
    this.db
      .prepare(`INSERT INTO work_organization(work_id,parent_id,project,tags_json,directories_json,revision)
      SELECT neighbor,NULL,'','[]','[]',1 FROM (
        SELECT from_work_id AS neighbor FROM work_references WHERE to_work_id=?
        UNION
        SELECT to_work_id AS neighbor FROM work_references WHERE from_work_id=?
      ) WHERE true
      ON CONFLICT(work_id) DO UPDATE SET revision=revision+1`)
      .run(id, id);
    this.db.prepare('DELETE FROM work_references WHERE from_work_id=? OR to_work_id=?').run(id, id);
    this.db
      .prepare(
        `UPDATE work_practices SET disabled_at=?
         WHERE disabled_at IS NULL AND source_run_id IN (SELECT id FROM runs WHERE task_id=?)`,
      )
      .run(new Date().toISOString(), id);
  }
  async update(id: string, raw: unknown) {
    const edit = parse(raw);
    if (edit.add) {
      if (edit.reference.workId === id) throw conflict('请选择另一项工作。');
      if (!(await this.readable(edit.reference.workId, edit.reference.attemptId)))
        throw conflict('无法引用，请核对这份成果能否下载。');
    }
    this.store.transaction(() => {
      const current = this.get(id);
      if (current.revision !== edit.revision) throw conflict('工作归属已有变化，请重新读取。');
      const { project, parentId, tags, directories } = edit.data ?? current;
      this.validate(id, parentId, project);
      if (project !== current.project) this.revokeProjectLinks(id);
      if (edit.reference) {
        const { workId, attemptId } = edit.reference;
        if (edit.add) {
          const target = this.project(workId);
          if (target !== project && !edit.allowCrossProject) throw conflict('需要明确允许跨项目引用。');
          this.db
            .prepare(`INSERT INTO work_references VALUES(?,?,?,?,?)
               ON CONFLICT(from_work_id,to_run_id) DO UPDATE SET from_project=excluded.from_project,to_project=excluded.to_project`)
            .run(id, workId, attemptId, project, target);
        } else {
          this.db
            .prepare('DELETE FROM work_references WHERE from_work_id=? AND to_work_id=? AND to_run_id=?')
            .run(id, workId, attemptId);
        }
      }
      this.db
        .prepare(`INSERT INTO work_organization VALUES(?,?,?,?,?,1)
    ON CONFLICT(work_id) DO UPDATE SET parent_id=excluded.parent_id,project=excluded.project,tags_json=excluded.tags_json,
    directories_json=excluded.directories_json,revision=revision+1`)
        .run(id, parentId, project, JSON.stringify(tags), JSON.stringify(directories));
    });
    return this.inspect(id);
  }
}
