export interface Session {
  session_token: string;
  codex_profile: { reason: string };
  real_execution: boolean;
  workspace_modes?: ('local' | 'worktree')[];
  accept: boolean;
  accepted_delivery: boolean;
}

export class RequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

let sessionRequest: Promise<Session> | null = null;
export function openSession() {
  return (sessionRequest ??= json<Session>('/api/session', { signal: AbortSignal.timeout(10000) }).catch(
    (error) => {
      sessionRequest = null;
      throw error;
    },
  ));
}

export async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, cache: 'no-store' });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    if (error?.code === 'LOCAL_SESSION_REQUIRED' || response.status === 403) sessionRequest = null;
    if (error?.code === 'LOCAL_SESSION_REQUIRED') throw new Error('工作台已重启。请重新尝试刚才的操作。');
    if (error?.code === 'RESOURCE_HELD') throw new Error('上一项工作还没有确认停止，暂时不能开始新工作。');
    if (error?.code === 'CAPABILITY_DISABLED') throw new Error('本机 Codex 暂时不可用，请核对本机配置。');
    throw new RequestError(
      typeof error?.message === 'string' ? error.message : '暂时无法完成请求，请重试。',
      typeof error?.code === 'string' ? error.code : undefined,
    );
  }
  return response.json();
}

export function resetSession() {
  sessionRequest = null;
}
export function hasSession() {
  return !!sessionRequest;
}
export async function post<T>(path: string, body: unknown, signal?: AbortSignal) {
  return json<T>(path, {
    signal: signal ?? AbortSignal.timeout(30000),
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-WorkOS-Session': (await openSession()).session_token },
    body: JSON.stringify(body),
  });
}
