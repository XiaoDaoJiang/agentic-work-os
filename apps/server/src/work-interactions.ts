import { once } from 'node:events';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { ApiError } from './contracts.js';
import type { WorkInteraction, WorkInteractionsView, WorkReply } from './work-contract.js';

export function interactionPipe(channel: string) {
  if (!/^[0-9a-f-]{36}$/.test(channel)) throw new Error('Invalid interaction channel');
  return process.platform === 'win32'
    ? '\\\\.\\pipe\\workos-' + channel
    : join(tmpdir(), 'workos-' + channel + '.sock');
}

export function receiveLines(socket: Socket, receive: (msg: unknown) => void) {
  const reader = createInterface({ input: socket, crlfDelay: Infinity });
  socket.on('error', () => socket.destroy());
  reader.on('error', () => socket.destroy());
  reader.on('line', (line) => {
    try {
      receive(JSON.parse(line));
    } catch {
      socket.destroy();
    }
  });
}

type Outcome = 'answered' | 'denied' | 'withdrawn' | 'expired';
type Fact = Pick<WorkInteraction, 'id' | 'kind' | 'blocking'> & { at: string; outcome?: Outcome };
type Entry = { prompt: WorkInteraction; reply?: WorkReply };
type Session = {
  channel: string;
  input?: { promptHash: string; received: () => void };
  workId: string;
  runId: string;
  server?: Server;
  socket?: Socket;
  entries: Map<string, Entry>;
};
const stale = () => new ApiError(409, 'INTERACTION_CLOSED', '这项请求已失效，请以当前工作为准。');
const invalid = () => new ApiError(400, 'INVALID_INPUT', '请按当前请求回答，不能更改操作范围。');

function parseReply(value: Record<string, unknown>, runId: string, prompt: WorkInteraction): WorkReply {
  const id = prompt.id;
  if (Object.keys(value).length !== 3) throw invalid();
  if (prompt.kind === 'permission') {
    if (value.decision !== 'decline') throw invalid();
    return { runId, id, decision: 'decline' };
  }
  const answers = value.answers;
  if (!Array.isArray(answers) || answers.length !== prompt.questions.length) throw invalid();
  return {
    runId,
    id,
    answers: prompt.questions.map((question, i) => {
      const answer: unknown = answers[i];
      if (
        typeof answer !== 'string' ||
        !answer.trim() ||
        answer.length > 1000 ||
        answer.includes('\0') ||
        (!question.allowText && !question.options.includes(answer))
      )
        throw invalid();
      return answer;
    }),
  };
}

export class WorkInteractions {
  private active?: Session;
  constructor(
    private readonly record: (
      runId: string,
      type: 'interaction.opened' | 'interaction.closed',
      fact: Fact,
    ) => void,
  ) {}

  async open(workId: string, runId: string, channel: string, input?: Session['input']) {
    if (this.active) throw new Error('Interaction channel busy');
    const server = createServer();
    const session: Session = { workId, runId, channel, input, entries: new Map() };
    this.active = session;
    server.once('connection', (socket) => {
      if (this.active !== session) {
        socket.destroy();
        return;
      }
      session.socket = socket;
      server.close();
      receiveLines(socket, (msg) => this.receive(session, msg));
      socket.once('close', () => {
        if (this.active === session) this.close(runId);
      });
    });
    server.maxConnections = 1;
    try {
      server.listen(interactionPipe(channel));
      await once(server, 'listening');
      if (this.active === session) session.server = server;
      else server.close();
    } catch (error) {
      if (this.active === session) this.close(runId);
      throw error;
    }
  }

  private finish(session: Session, entry: Entry, outcome: Outcome) {
    const { id, kind, blocking } = entry.prompt;
    this.record(session.runId, 'interaction.closed', {
      id,
      kind,
      blocking,
      at: new Date().toISOString(),
      outcome,
    });
    entry.prompt.state = outcome === 'answered' || outcome === 'denied' ? 'confirmed' : 'expired';
  }

  private receive(session: Session, raw: unknown) {
    if (
      this.active !== session ||
      !raw ||
      typeof raw !== 'object' ||
      !('id' in raw) ||
      typeof raw.id !== 'string'
    )
      return;
    if ('kind' in raw && raw.kind === 'input.received') {
      const { input, channel } = session;
      if (input && raw.id === channel && 'promptHash' in raw && raw.promptHash === input.promptHash) {
        session.input = undefined;
        input.received();
      }
      return;
    }
    const entry = session.entries.get(raw.id);
    if ('resolved' in raw && raw.resolved === true) {
      if (!entry || entry.prompt.state === 'confirmed' || entry.prompt.state === 'expired') return;
      this.finish(
        session,
        entry,
        entry.reply ? (entry.prompt.kind === 'question' ? 'answered' : 'denied') : 'withdrawn',
      );
      return;
    }
    if (entry || !('kind' in raw) || (raw.kind !== 'question' && raw.kind !== 'permission')) throw invalid();
    const { id, kind } = raw;
    if (!('blocking' in raw) || typeof raw.blocking !== 'boolean') throw invalid();
    const blocking = raw.blocking;
    let prompt: WorkInteraction;
    if (kind === 'permission') {
      if (!('operation' in raw) || (raw.operation !== 'command' && raw.operation !== 'file')) throw invalid();
      prompt = { kind, id, blocking, state: 'pending', operation: raw.operation };
    } else {
      if (!('questions' in raw) || !Array.isArray(raw.questions) || !raw.questions.length) throw invalid();
      const questions = raw.questions.map((q) => {
        if (
          typeof q?.text !== 'string' ||
          q.isSecret ||
          !Array.isArray(q.options) ||
          !q.options.every((v: unknown) => typeof v === 'string') ||
          typeof q.allowText !== 'boolean'
        )
          throw invalid();
        return { text: q.text, options: q.options, allowText: q.allowText };
      });
      prompt = { kind, id, blocking, state: 'pending', questions };
    }
    this.record(session.runId, 'interaction.opened', { id, kind, blocking, at: new Date().toISOString() });
    session.entries.set(id, { prompt });
  }

  view(runId: string): WorkInteractionsView | undefined {
    const session = this.active;
    if (!session || session.runId !== runId || !session.socket) return;
    return {
      capabilities: {
        access: 'workspace-write',
        network: false,
        approval: 'never',
        reviewer: 'none',
        ask: true,
        steer: false,
      },
      requests: Array.from(session.entries.values(), (entry) => entry.prompt),
    };
  }

  respond(workId: string, raw: unknown) {
    const session = this.active;
    if (!session || session.workId !== workId || !session.socket?.writable) throw stale();
    if (!raw || typeof raw !== 'object' || !('id' in raw) || typeof raw.id !== 'string' || !('runId' in raw))
      throw invalid();
    if (raw.runId !== session.runId) throw stale();
    const entry = session.entries.get(raw.id);
    if (!entry || entry.prompt.state === 'expired') throw stale();
    const reply = parseReply(raw, session.runId, entry.prompt);
    if (entry.reply) {
      if (JSON.stringify(entry.reply) !== JSON.stringify(reply)) throw stale();
    } else {
      session.socket.write(JSON.stringify(reply) + '\n');
      entry.reply = reply;
      entry.prompt.state = 'submitted';
    }
    return { id: entry.prompt.id, state: entry.prompt.state };
  }

  close(runId: string) {
    const session = this.active;
    if (!session || session.runId !== runId) return;
    this.active = undefined;
    if (session.server?.listening) session.server.close();
    session.socket?.destroy();
    for (const entry of session.entries.values())
      if (entry.prompt.state === 'pending' || entry.prompt.state === 'submitted')
        this.finish(session, entry, 'expired');
  }
}
