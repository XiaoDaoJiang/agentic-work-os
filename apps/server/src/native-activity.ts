import type { NativeAssistant } from './work-contract.js';

const labels = new Map([
  ['pendingInit', '准备中'],
  ['running', '处理中'],
  ['completed', '已完成'],
  ['interrupted', '已中断'],
  ['errored', '发生错误'],
  ['shutdown', '已关闭'],
  ['notFound', '找不到记录'],
]);
const identifier = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

// One stateless driver invocation per run. Never share native identities across runs.
export class NativeActivity {
  readonly children = new Map<string, NativeAssistant>();
  private root?: string;
  private turn?: string;

  observe(event: unknown, publish: (assistant: NativeAssistant) => void) {
    if (!event || typeof event !== 'object') return;
    const row = event as Record<string, unknown>;
    if (!this.root && row.type === 'turn.started' && identifier(row.thread_id) && identifier(row.turn_id)) {
      this.root = row.thread_id;
      this.turn = row.turn_id;
    }
    if (
      row.type !== 'collaboration' ||
      !this.root ||
      !identifier(row.thread) ||
      !identifier(row.turn) ||
      (row.thread === this.root ? row.turn !== this.turn : !this.children.has(row.thread)) ||
      row.senderThreadId !== row.thread ||
      !Array.isArray(row.receiverThreadIds)
    )
      return;
    for (const id of row.receiverThreadIds) {
      if (!identifier(id) || id === this.root) continue;
      const parent = row.thread === this.root ? null : row.thread;
      const previous = this.children.get(id);
      if (previous ? previous.parent !== parent || previous.result : row.tool !== 'spawnAgent') continue;
      const states = row.agentsStates as Record<string, { status?: string; message?: string }> | undefined;
      const state = states?.[id];
      const status = labels.get(state?.status ?? '') ?? '暂无状态';
      const result =
        state?.status === 'completed' && typeof state.message === 'string' && state.message.trim();
      if (previous && (status === '暂无状态' || (previous.status === '已完成' && !result))) continue;
      if (previous?.status === status && !result) continue;
      const assistant = { id, parent, status, ...(result ? { result } : {}) };
      this.children.set(id, assistant);
      publish(assistant);
    }
  }
}
