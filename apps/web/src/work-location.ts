export function readRoute() {
  const params = new URLSearchParams(window.location.search);
  return { workId: params.get('work'), runId: params.get('runId'), archive: params.get('archive') === '1' };
}

export function workHref(id: string, runId?: string | null) {
  const params = new URLSearchParams({ work: id });
  if (runId) params.set('runId', runId);
  return '/?' + params;
}

export function returnToWork({ workId, runId, archive }: ReturnType<typeof readRoute>) {
  if (workId) return { href: workHref(workId, runId), label: '返回刚才的工作' };
  if (archive) return { href: '/?archive=1', label: '返回归档列表' };
}
