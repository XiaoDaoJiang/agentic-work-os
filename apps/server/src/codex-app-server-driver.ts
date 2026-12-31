import { NativeActivity } from './native-activity.js';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { streamText } from 'ai';
import { createCodexAppServer } from 'ai-sdk-provider-codex-cli';
import { codexInvocation, promptHash } from './codex-adapter.js';
import { codexQuestions } from './codex-questions.js';

async function emit(value: unknown) {
  if (!process.stdout.write(JSON.stringify(value) + '\n')) await once(process.stdout, 'drain');
}

async function main() {
  const input = JSON.parse(process.argv[2] ?? 'null');
  const keys = Object.keys(input ?? {}).filter(key=>key!=='interactionId').sort().join(',');
  const fromFile = keys === 'cwd,executable,model,promptHash';
  if (!fromFile && keys !== 'cwd,executable,model,prompt') throw new Error('Invalid driver input');
  const prompt = fromFile ? readFileSync(resolve('..','instruction.txt'),'utf8') : input.prompt;
  const receivedHash = fromFile ? promptHash(prompt) : undefined;
  if (fromFile && receivedHash !== input.promptHash) throw new Error('Work input changed');
  codexInvocation(input.cwd, prompt, input.model, input.executable);
  let protocolWarning = false;
  const abort=new AbortController();
  const rejectProtocol = () => { protocolWarning = true; process.exitCode = 1; abort.abort(); };
  const questions=await codexQuestions(input.interactionId,abort);
  // This process owns exactly one stateless app-server instance.
  const activity = new NativeActivity();
  const publish = (assistant: unknown) => process.stdout.write(JSON.stringify({ type:'assistant', assistant }) + '\n');
  process.on('awos:collaboration', ({ threadId, turnId, item }) => {
    activity.observe({ ...item, type:'collaboration', thread:threadId, turn:turnId }, publish);
  });
  const provider = createCodexAppServer({ defaultSettings: {
    codexPath: input.executable, cwd: input.cwd, threadMode: 'stateless',
    approvalPolicy: 'never', sandboxPolicy: 'workspace-write', autoApprove: false,
    serverRequests:questions.handlers,
    configOverrides: { model_provider: 'openai', notify: [], 'windows.sandbox': 'elevated', 'features.unified_exec': false, 'features.apps': false, 'features.hooks': false, 'features.plugins': false },
    connectionTimeoutMs: 15000, requestTimeoutMs: 30000,
    logger: { debug() {}, info() {}, warn: rejectProtocol, error: rejectProtocol },
  } });
  let completed = false;
  const answers: string[] = [];
  let lastMessage = '';
  try {
    const result = streamText({ model: provider(input.model), prompt, maxRetries: 0, abortSignal: abort.signal, include: { rawChunks: true } });
    for await (const part of result.fullStream) {
      if (part.type === 'error') throw part.error;
      if (part.type === 'raw') {
        const event = part.rawValue as { method?: string; params?: {
          threadId?: string; turn?: { id?: string; status?: string };
          item?: { type?: string; text?: string; phase?: string | null };
        } };
        const item = event.params?.item;
        if(event.method==='serverRequest/resolved')questions.resolved(event.params);
        if (event.method === 'item/completed' && item?.type === 'agentMessage' && typeof item.text === 'string') {
          if (item.phase === 'final_answer' || item.phase === 'partial_answer') answers.push(item.text);
          else if (item.phase === 'commentary') await emit({type:'activity', text:item.text});
          else if (!item.phase) lastMessage = item.text;
        }
        if (event.method === 'turn/started' || event.method === 'turn/completed') {
          const turn = event.params?.turn;
          if (receivedHash && event.method === 'turn/started' && event.params?.threadId && turn?.id)
            questions.received(receivedHash);
          const notice = { type: event.method.replace('/', '.'), thread_id: event.params?.threadId, turn_id: turn?.id, status: turn?.status };
          activity.observe(notice, publish);
          await emit(notice);
          if (event.method === 'turn/completed') completed = turn?.status === 'completed';
        }
      } else if (['text-delta', 'reasoning-delta', 'tool-call', 'tool-result', 'tool-error'].includes(part.type)) await emit(part);
    }
    if (abort.signal.aborted||!completed) throw new Error('Codex turn did not complete successfully');
  } finally {
    questions.close();
    // The outer Runner still proves process exit, descendant cleanup and output drain.
    await provider.close();
  }
  // The provider can silently discard malformed messages after warning; never accept that stream.
  if (protocolWarning) throw new Error('Codex Provider reported an incomplete or invalid protocol stream');
  const text = (answers.length ? answers.join('\n\n') : lastMessage).trim();
  if (text) await emit({type: 'answer', text});
}

// An unresolved SDK stream does not keep Node alive after its child crashes.
process.exitCode = 1;
main().then(() => { process.exitCode = 0; }).catch(async error => {
  process.exitCode = 1;
  await emit({ type: 'agent.error', message: String(error instanceof Error ? error.message : error).slice(0,4000) });
});
