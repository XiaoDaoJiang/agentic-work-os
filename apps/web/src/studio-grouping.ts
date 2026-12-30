import type { CodeTask, CodeRun } from '../../server/src/contracts';
import type {
  WorkOrganizationData,
  WorkOrganizationDetail,
  WorkSummary,
} from '../../server/src/work-contract';

export type Organizing = ReadonlyMap<string, WorkOrganizationData>;
export const groups = ['工作树', '按状态', '按项目', '按目录', '按标签'] as const;
export type Group = (typeof groups)[number];

export function modeLabel(mode: WorkSummary['mode'] | null, driverName: string | null = 'Codex') {
  if (mode !== 'codex') return mode === 'demo' ? '演示' : '';
  return driverName ? `本机 ${driverName}` : '本机执行';
}

export function ancestors(id: string, index: Organizing) {
  const path: string[] = [];
  const seen = new Set([id]);
  let parent = index.get(id)?.parentId;
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    path.push(parent);
    parent = index.get(parent)?.parentId;
  }
  return path.reverse();
}

export function pathOf(id: string, index: Organizing, titles: ReadonlyMap<string, string>) {
  return ancestors(id, index)
    .map((key) => titles.get(key))
    .filter(Boolean)
    .join(' / ');
}

export type RecordSummary =
  | WorkSummary
  | {
      id: string;
      title: string;
      directory: string;
      location?: CodeTask['workspace_mode'];
      latestRunId?: string;
      distinction: string;
      createdAt: string;
      updatedAt: string;
      mode: WorkSummary['mode'] | null;
      driverName?: string | null;
      state: WorkSummary['state'] | 'draft' | 'finished' | 'unverified';
      archivedAt: null;
      pendingRequests?: never;
    };

function projectState(task: CodeTask, run?: CodeRun): RecordSummary['state'] {
  if (!run) return 'draft';
  switch (run.state) {
    case 'waiting_review':
      return 'ready';
    case 'completed':
      return task.state === 'done' ? 'accepted' : 'finished';
    case 'succeeded':
      return run.input_snapshot.task.workspace_mode === 'local' ||
        run.execution_mode === 'mock' ||
        run.input_snapshot.verification
        ? 'finished'
        : 'unverified';
    default:
      return run.state;
  }
}

export function projectRecords(tasks: CodeTask[], runs: CodeRun[]): RecordSummary[] {
  const latest = new Map<string, CodeRun>();
  for (const run of runs) {
    if (!latest.has(run.task_id)) latest.set(run.task_id, run);
  }
  return tasks.map((task) => {
    const run = latest.get(task.id);
    return {
      id: task.id,
      title: task.goal,
      latestRunId: run?.id,
      directory: task.repository_path,
      location: task.workspace_mode,
      distinction: task.repository_path.split(/[\\/]/).filter(Boolean).at(-1) || task.repository_path,
      createdAt: task.created_at,
      updatedAt: run?.created_at && run.created_at > task.updated_at ? run.created_at : task.updated_at,
      mode: !run ? null : run.execution_mode === 'mock' ? 'demo' : 'codex',
      driverName: run?.driverName,
      state: projectState(task, run),
      archivedAt: null,
    };
  });
}

type Item = { work: RecordSummary; depth: number; branch: boolean };
export function arrange(
  records: RecordSummary[],
  index: Organizing,
  mode: Group,
  collapsed: ReadonlySet<string>,
  state: (work: RecordSummary) => string,
) {
  const buckets = new Map<string, Item[]>();
  const children = new Map<string, RecordSummary[]>();
  const add = (label: string, work: RecordSummary, depth = 0, branch = false) => {
    let items = buckets.get(label);
    if (!items) {
      items = [];
      buckets.set(label, items);
    }
    items.push({ work, depth, branch });
  };
  if (mode === '工作树') {
    const visible = new Set(records.map((w) => w.id));
    const roots: RecordSummary[] = [];
    for (const work of records) {
      const parent = index.get(work.id)?.parentId;
      if (!parent || !visible.has(parent)) roots.push(work);
      else {
        let list = children.get(parent);
        if (!list) {
          list = [];
          children.set(parent, list);
        }
        list.push(work);
      }
    }
    const stack = roots.reverse().map((work) => ({ work, depth: 0 }));
    while (stack.length) {
      const { work, depth } = stack.pop()!;
      const kids = children.get(work.id);
      add('', work, depth, !!kids);
      if (kids && !collapsed.has(work.id)) {
        for (const child of kids.reverse()) stack.push({ work: child, depth: depth + 1 });
      }
    }
  } else {
    const directoryNames = new Map<string, string>();
    for (const work of records) {
      const org = index.get(work.id);
      if (mode === '按状态') add(state(work), work);
      if (mode === '按项目') add('directory' in work ? work.distinction : org?.project || '未分项目', work);
      if (mode === '按标签') for (const tag of org?.tags.length ? org.tags : ['未加标签']) add(tag, work);
      if (mode === '按目录') {
        const folder = 'directory' in work ? work.directory : (org?.directories[0] ?? '未关联目录');
        const key = folder.normalize().toLowerCase().replaceAll('\\', '/').replace(/\/+$/, '');
        if (!directoryNames.has(key)) directoryNames.set(key, folder);
        add(directoryNames.get(key)!, work);
      }
    }
  }
  return Array.from(buckets, ([label, items]) => ({ label, items }));
}

export function neighbors(row: WorkOrganizationDetail, index: Organizing) {
  return {
    parent: row.parentId,
    children: [...index.values()].filter((item) => item.parentId === row.workId).map((item) => item.workId),
    references: row.references,
    backlinks: row.backlinks,
  };
}
