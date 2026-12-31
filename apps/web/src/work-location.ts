export function readRoute(url = new URL(location.href)) {
  const hash = new URLSearchParams(url.hash.slice(1));
  const taskId = hash.get('task') ?? '';
  const runId = hash.get('run') ?? '';
  const project = !!(taskId || runId);
  const params = url.searchParams;
  const workId = project ? null : params.get('work');
  return {
    conversation: !project && !workId ? params.get('conversation') : null,
    workId,
    runId: workId ? params.get('runId') : null,
    archive: !project && !workId && params.get('archive') === '1',
    selection: { taskId, runId },
  };
}

export function projectHref(taskId: string, runId?: string) {
  if (!taskId && !runId) return '/';
  const params = new URLSearchParams({ task: taskId });
  if (runId) params.set('run', runId);
  return '/#' + params;
}

export function workHref(id: string, runId?: string | null) {
  const params = new URLSearchParams({ work: id });
  if (runId) params.set('runId', runId);
  return '/?' + params;
}
