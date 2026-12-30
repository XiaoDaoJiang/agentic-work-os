import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { codexInvocation } from '../dist/codex-adapter.js';

const fixture = fileURLToPath(new URL('./fixtures/codex-app-server.mjs', import.meta.url));

async function launch(t, mode, channel, filePrompt) {
  const root = mkdtempSync(join(tmpdir(), 'workos-questions-'));
  const dir = filePrompt ? join(root, 'workspace') : root;
  if (filePrompt) {
    mkdirSync(dir);
    writeFileSync(join(root, 'instruction.txt'), filePrompt);
  }
  const invocation = codexInvocation(
    dir,
    filePrompt ?? 'synthetic',
    mode,
    fixture,
    filePrompt ? 'file' : 'inline',
    channel,
  );
  const child = spawn(invocation.program, invocation.argv, {
    cwd: dir,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let text = '';
  child.stdout.on('data', (data) => {
    text += data;
  });
  child.stderr.on('data', (data) => {
    text += data;
  });
  const closed = once(child, 'close');
  const timeout = setTimeout(() => child.kill(), 17000);
  t.after(() => {
    clearTimeout(timeout);
    if (child.exitCode === null && child.signalCode === null) child.kill();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  return {
    closed,
    text: () => text,
    rpc: () => readFileSync(join(dir, 'rpc.jsonl'), 'utf8').trim().split('\n').map(JSON.parse),
  };
}

test('only an accepted turn confirms a complete file input, independent of prompt layout', async (t) => {
  const { WorkInteractions } = await import('../dist/work-interactions.js');
  const prompt = 'Compare prices.\n\n<read-only>报价 800 元。\n  </read-only>';
  for (const mode of ['rpc-error', 'work-result']) {
    const channel = randomUUID();
    const bridge = new WorkInteractions(() => assert.fail('unexpected question'));
    let received = 0;
    await bridge.open('work', mode, channel, {
      promptHash: createHash('sha256').update(prompt).digest('hex'),
      received: () => received++,
    });
    t.after(() => bridge.close(mode));
    const child = await launch(t, mode, channel, prompt);
    const [code] = await child.closed;
    assert.equal(code, mode === 'rpc-error' ? 1 : 0);
    const calls = child.rpc();
    assert.ok(calls.find((m) => m.method === 'turn/start').params.input[0].text.endsWith(prompt));
    assert.ok(!JSON.stringify(calls).includes(channel) && !child.text().includes(channel));
    assert.equal(received, mode === 'rpc-error' ? 0 : 1);
  }
});

test('a closed interaction pipe does not expose the runtime id in diagnostics', async (t) => {
  const channel = randomUUID();
  const child = await launch(t, 'work-result', channel);
  const [code] = await child.closed;
  assert.equal(code, 1);
  assert.ok(!child.text().includes(channel));
});

test('an unsupported confidential question never becomes an empty reply or a public prompt', async (t) => {
  const { WorkInteractions } = await import('../dist/work-interactions.js');
  const channel = randomUUID();
  const events = [];
  const bridge = new WorkInteractions((...event) => events.push(event));
  await bridge.open('work_synthetic', 'secret-run', channel);
  t.after(() => bridge.close('secret-run'));
  const child = await launch(t, 'secret', channel);
  const [code] = await child.closed;
  assert.equal(code, 1);
  assert.equal(
    child.rpc().some((m) => m.id === 'site' && m.result),
    false,
  );
  assert.ok(!child.text().includes('不可显示的合成问题'));
  assert.deepEqual(events, []);
});

test('closing a channel during startup never strands the stop operation', { timeout: 3000 }, async () => {
  const { WorkInteractions } = await import('../dist/work-interactions.js');
  const bridge = new WorkInteractions(() => assert.fail('no prompt was submitted'));
  const opening = bridge.open('work_a', 'run_aborted', randomUUID());
  bridge.close('run_aborted');
  await opening;
  assert.equal(bridge.view('run_aborted'), undefined);
});

test('two simultaneous questions and one permission reach only their own native callbacks', async (t) => {
  const { WorkInteractions } = await import('../dist/work-interactions.js');
  const events = [];
  const bridge = new WorkInteractions((run, type, fact) => events.push({ run, type, fact }));
  const channel = randomUUID();
  const runId = 'attempt_1';
  await bridge.open('work_one', runId, channel);
  t.after(() => bridge.close(runId));
  const driver = await launch(t, 'questions', channel);
  for (let i = 0; i < 250 && bridge.view(runId)?.requests.length !== 3; i++) await wait(40);
  const requests = bridge.view(runId)?.requests;
  assert.equal(requests?.length, 3);
  const [site, count, permit] = requests;
  assert.equal(site.kind, 'question');
  assert.equal(count.blocking, false);
  assert.equal(permit.kind, 'permission');
  const send = (id, data) => bridge.respond('work_one', { runId, id, ...data });
  const timeAnswer = '周六晚上七点';
  const answers = ['室内', timeAnswer];
  assert.throws(() => bridge.respond('work_other', { runId, id: site.id, answers }), { status: 409 });
  assert.throws(() => bridge.respond('work_one', { runId: 'other', id: site.id, answers }), { status: 409 });
  assert.throws(() => send(site.id, { answers: ['不是选项', timeAnswer] }), { status: 400 });
  assert.throws(() => send(permit.id, { decision: 'allow' }), { status: 400 });
  assert.throws(() => send(permit.id, { answers }), { status: 400 });
  assert.throws(() => send(site.id, { decision: 'decline' }), { status: 400 });
  send(count.id, { answers: ['100'] });
  send(count.id, { answers: ['100'] });
  assert.throws(() => send(count.id, { answers: ['150'] }), { status: 409 });
  send(permit.id, { decision: 'decline' });
  send(site.id, { answers });
  assert.equal(bridge.view(runId).requests[0].state, 'submitted');
  const [exit] = await driver.closed;
  assert.equal(exit, 0, driver.text());
  const responses = driver.rpc().filter((m) => ['site', 2, 'approve'].includes(m.id) && m.result);
  assert.deepEqual(
    responses.map((m) => m.id),
    [2, 'approve', 'site'],
  );
  assert.deepEqual(
    responses.map((m) => m.result),
    [
      { answers: { short: { answers: ['100'] } } },
      { decision: 'decline' },
      { answers: { where: { answers: ['室内'] }, when: { answers: [timeAnswer] } } },
    ],
  );
  assert.equal(events.filter((e) => e.type === 'interaction.opened').length, 3);
  assert.deepEqual(
    events.filter((e) => e.type === 'interaction.closed').map((e) => e.fact.outcome),
    ['answered', 'denied', 'answered'],
  );
  const logged = JSON.stringify(events) + driver.text();
  assert.ok(!logged.includes(timeAnswer));
  assert.doesNotMatch(logged, /unrelated-path|雨天去哪里/);
  assert.throws(() => send(site.id, { answers }), { status: 409 });
});

test('a second question protocol maps the same single-choice facts but never exposes hidden fields', async () => {
  const { questionPrompt } = await import('../dist/codex-questions.js');
  const choice = { question: '在哪里？', options: [{ label: '室内', description: '无需额外费用' }] };
  const codex = questionPrompt([{ id: 'where', ...choice, isSecret: false, isOther: true }]);
  const alternate = {
    tool_name: 'AskUserQuestion',
    input: { questions: [{ ...choice, multiSelect: false }] },
  };
  const convert = (req) =>
    req.tool_name === 'AskUserQuestion' && req.input.questions.every((q) => q.multiSelect === false)
      ? questionPrompt(
          req.input.questions.map((q) => ({ ...q, isOther: true, isSecret: q.isSecret ?? false })),
        )
      : undefined;
  assert.deepEqual(convert(alternate), codex);
  assert.deepEqual(codex, {
    kind: 'question',
    questions: [{ text: '在哪里？', options: ['室内'], allowText: true }],
  });
  assert.equal(convert({ ...alternate, tool_name: 'Bash' }), undefined);
  assert.equal(questionPrompt([{ ...choice, isSecret: true }]), undefined);
  assert.equal(
    questionPrompt([
      { ...choice, isSecret: false },
      { ...choice, isSecret: true },
    ]),
    undefined,
  );
});

test('connection loss expires pending requests and late replies cannot reach a replacement channel', async (t) => {
  const { WorkInteractions, interactionPipe } = await import('../dist/work-interactions.js');
  const { createConnection } = await import('node:net');
  const events = [];
  const bridge = new WorkInteractions((runId, type, fact) => events.push({ runId, type, ...fact }));
  async function connect(runId, id) {
    const channel = randomUUID();
    await bridge.open('work_a', runId, channel);
    const client = createConnection(interactionPipe(channel));
    await once(client, 'connect');
    client.write(JSON.stringify({ kind: 'permission', id, blocking: true, operation: 'command' }) + '\n');
    for (let i = 0; i < 100 && !bridge.view(runId)?.requests.length; i++) await wait(10);
    assert.equal(bridge.view(runId)?.requests.length, 1);
    t.after(() => {
      client.destroy();
      bridge.close(runId);
    });
    return client;
  }
  const old = await connect('run_1', 'p1');
  const pending = { runId: 'run_1', id: 'p1', decision: 'decline' };
  bridge.respond('work_a', pending);
  old.destroy();
  for (let i = 0; i < 100 && events.length < 2; i++) await wait(10);
  assert.equal(events[1].outcome, 'expired');
  const fresh = await connect('run_2', 'p2');
  assert.throws(() => bridge.respond('work_a', pending), { status: 409 });
  assert.throws(() => bridge.respond('work_a', { ...pending, runId: 'run_2' }), { status: 409 });
  fresh.write(JSON.stringify({ resolved: true, id: 'p1' }) + '\n');
  fresh.write(JSON.stringify({ resolved: true, id: 'p2' }) + '\n');
  for (let i = 0; i < 100 && events.length < 4; i++) await wait(10);
  assert.equal(events[3].outcome, 'withdrawn');
  assert.throws(() => bridge.respond('work_a', { ...pending, runId: 'run_2', id: 'p2' }), { status: 409 });
  bridge.close('run_2');
  assert.equal(events.length, 4);
});

for (const mode of ['wrong-thread', 'wrong-turn']) {
  test('out-of-scope native questions never issue replies or approvals: ' + mode, async (t) => {
    const { WorkInteractions } = await import('../dist/work-interactions.js');
    const channel = randomUUID();
    const events = [];
    const bridge = new WorkInteractions((...event) => events.push(event));
    await bridge.open('work_synthetic', 'foreign', channel);
    t.after(() => bridge.close('foreign'));
    const child = await launch(t, mode, channel);
    const [code] = await child.closed;
    assert.deepEqual(events, []);
    assert.deepEqual(
      child.rpc().filter((m) => ['site', 2, 'approve'].includes(m.id) && m.result),
      [],
    );
    assert.equal(code, 1);
  });
}
test('a reused native id is rejected and a withdrawn request settles without answering', async (t) => {
  const { WorkInteractions } = await import('../dist/work-interactions.js');
  const { codexQuestions } = await import('../dist/codex-questions.js');
  const channel = randomUUID(),
    events = [];
  const bridge = new WorkInteractions((run, type, fact) => events.push({ run, type, fact }));
  await bridge.open('work', 'current', channel);
  const abort = new AbortController();
  const driver = await codexQuestions(channel, abort);
  t.after(() => {
    driver.close();
    bridge.close('current');
  });
  const ask = (id) =>
    driver.handlers.onToolRequestUserInput({
      id,
      params: {
        threadId: 't',
        turnId: 'a',
        itemId: 'i',
        questions: [{ id: 'q', question: '模拟问题', isSecret: false, isOther: true, options: null }],
      },
    });
  const request = ask(1);
  for (let i = 0; i < 100 && !bridge.view('current')?.requests.length; i++) await wait(10);
  bridge.respond('work', { id: bridge.view('current').requests[0].id, runId: 'current', answers: ['室内'] });
  assert.deepEqual(await request, { answers: { q: { answers: ['室内'] } } });
  driver.resolved({ threadId: 't', requestId: 1 });
  const withdrawal = ask(2);
  for (let i = 0; i < 100 && events.length < 3; i++) await wait(10);
  driver.resolved({ threadId: 't', requestId: 2 });
  assert.equal(await Promise.race([withdrawal, wait(500, 'timeout')]), undefined);
  for (let i = 0; i < 100 && events.length < 4; i++) await wait(10);
  assert.equal(events[3].fact.outcome, 'withdrawn');
  const reused = ask(1);
  driver.resolved({ threadId: 't', requestId: 1 });
  assert.equal(await Promise.race([reused, wait(500, 'timeout')]), undefined);
  assert.equal(abort.signal.aborted, true);
  assert.equal(events.length, 4);
  for (let i = 0; i < 100 && bridge.view('current'); i++) await wait(10);
  assert.equal(bridge.view('current'), undefined);
});
