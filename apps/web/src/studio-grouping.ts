import type {
  WorkOrganizationData,
  WorkOrganizationDetail,
  WorkSummary,
} from '../../server/src/work-contract';

export type Organizing = ReadonlyMap<string, WorkOrganizationData>;
export const groups = ['工作树', '按状态', '按项目', '按目录', '按标签'] as const;
export type Group = (typeof groups)[number];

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

type Item = { work: WorkSummary; depth: number; branch: boolean };
export function arrange(
  records: WorkSummary[],
  index: Organizing,
  mode: Group,
  collapsed: ReadonlySet<string>,
  state: (work: WorkSummary) => string,
) {
  const buckets = new Map<string, Item[]>();
  const children = new Map<string, WorkSummary[]>();
  const add = (label: string, work: WorkSummary, depth = 0, branch = false) => {
    let items = buckets.get(label);
    if (!items) {
      items = [];
      buckets.set(label, items);
    }
    items.push({ work, depth, branch });
  };
  if (mode === '工作树') {
    const visible = new Set(records.map((w) => w.id));
    const roots: WorkSummary[] = [];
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
      if (mode === '按项目') add(org?.project || '未分项目', work);
      if (mode === '按标签') for (const tag of org?.tags.length ? org.tags : ['未加标签']) add(tag, work);
      if (mode === '按目录')
        for (const folder of org?.directories.length ? org.directories : ['未关联目录']) {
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
