import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import type { CodexAppServerRequestHandlers } from 'ai-sdk-provider-codex-cli';
import type { WorkInteraction, WorkPrompt, WorkReply } from './work-contract.js';
import { interactionPipe, receiveLines } from './work-interactions.js';

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function questionPrompt(questions: unknown[]): WorkPrompt | undefined {
  if (!questions.length) return;
  const fields: Extract<WorkPrompt, { kind: 'question' }>['questions'] = [];
  for (const row of questions) {
    if (!object(row) || row.isSecret !== false || typeof row.question !== 'string' || !row.question.trim())
      return;
    const options: string[] = [];
    if (row.options != null) {
      if (!Array.isArray(row.options)) return;
      for (const option of row.options) {
        if (!object(option) || typeof option.label !== 'string' || !option.label.trim()) return;
        options.push(option.label);
      }
    }
    fields.push({ text: row.question, options, allowText: !options.length || row.isOther === true });
  }
  return { kind: 'question', questions: fields };
}

type NativeRequest = { id: unknown; params: { threadId: string; turnId: string } };
type ReplyHandler = (response?: WorkReply) => void;

export async function codexQuestions(channel: string | undefined, abort: AbortController) {
  const socket = channel ? createConnection(interactionPipe(channel)) : undefined;
  if (socket) {
    try {
      await once(socket, 'connect');
    } catch {
      throw new Error('Interaction channel unavailable');
    }
  }
  const callbacks = new Map<string, ReplyHandler>();
  const routed = new Map<string, string | null>();
  const key = (thread: unknown, id: unknown) => JSON.stringify([thread, id]);
  let finished = false;

  function close() {
    if (finished) return;
    finished = true;
    for (const resolve of callbacks.values()) resolve();
    callbacks.clear();
    routed.clear();
    socket?.end();
  }
  abort.signal.addEventListener('abort', close, { once: true });
  function stop() {
    abort.abort();
    return undefined;
  }
  if (socket) {
    socket.on('close', () => {
      if (!finished) stop();
    });
    receiveLines(socket, (msg) => {
      if (!object(msg) || typeof msg.id !== 'string') return;
      const callback = callbacks.get(msg.id);
      if (!callback) return;
      callbacks.delete(msg.id);
      if (typeof msg.runId !== 'string') {
        callback();
        stop();
        return;
      }
      if (msg.decision === 'decline') callback({ runId: msg.runId, id: msg.id, decision: 'decline' });
      else if (Array.isArray(msg.answers) && msg.answers.every((value) => typeof value === 'string'))
        callback({ runId: msg.runId, id: msg.id, answers: msg.answers });
      else {
        callback();
        stop();
      }
    });
  }

  function ask(req: NativeRequest, prompt: WorkPrompt, blocking: boolean) {
    const address = key(req.params.threadId, req.id);
    if (
      abort.signal.aborted ||
      finished ||
      !socket?.writable ||
      !req.params.threadId ||
      !req.params.turnId ||
      routed.has(address)
    )
      return stop();
    const id = randomUUID();
    routed.set(address, id);
    return new Promise<WorkReply | undefined>((resolve) => {
      callbacks.set(id, resolve);
      const record: WorkInteraction = { ...prompt, blocking, id, state: 'pending' };
      socket.write(JSON.stringify(record) + '\n');
    });
  }

  async function refuse(req: NativeRequest, operation: 'file' | 'command') {
    if (socket) await ask(req, { kind: 'permission', operation }, true);
    return { decision: 'decline' as const };
  }

  const handlers: CodexAppServerRequestHandlers = {
    onToolRequestUserInput: async (request) => {
      const params = request.params;
      if (!Array.isArray(params.questions)) return stop();
      const prompt = questionPrompt(params.questions);
      const ids = params.questions.map((row) => (object(row) ? row.id : undefined));
      if (
        !prompt ||
        !ids.every((id): id is string => typeof id === 'string' && id.length > 0) ||
        new Set(ids).size !== ids.length
      )
        return stop();
      const response = await ask(request, prompt, !('isBlocking' in params) || params.isBlocking !== false);
      if (!response) return;
      if (!('answers' in response)) return stop();
      return { answers: Object.fromEntries(ids.map((id, i) => [id, { answers: [response.answers[i]] }])) };
    },
    onCommandExecutionApproval: (req) => refuse(req, 'command'),
    onFileChangeApproval: (req) => refuse(req, 'file'),
    onUnhandled: async (req) =>
      req.method === 'item/permissions/requestApproval' ? { permissions: {}, scope: 'turn' } : undefined,
  };
  return {
    handlers,
    received(promptHash: string) {
      socket?.write(JSON.stringify({ kind: 'input.received', id: channel, promptHash }) + '\n');
    },
    resolved(params: unknown) {
      if (!object(params)) return;
      const address = key(params.threadId, params.requestId);
      const id = routed.get(address);
      if (!id) return;
      routed.set(address, null);
      callbacks.get(id)?.();
      callbacks.delete(id);
      socket?.write(JSON.stringify({ id, resolved: true }) + '\n');
    },
    close,
  };
}
