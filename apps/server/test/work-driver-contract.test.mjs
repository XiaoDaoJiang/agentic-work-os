import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { codexDriver as codex } from '../dist/codex-adapter.js';
import { runnerSupported, sha256File } from '../dist/execution-profile.js';
import { RealExecutor } from '../dist/real-executor.js';
import { workAnswer } from '../dist/work-output.js';
import { Store } from '../dist/store.js';
import { WorkService } from '../dist/work-service.js';
import { fixturePipelineBudget, waitForFixture } from '../../../tools/verify-verification.mjs';

const neutral = {
  id: 'test-neutral',
  name: '离线助手',
  invoke(_cwd, prompt, model, executable, via, channel) {
    const input = via === 'file' ? { channel } : { prompt };
    return {
      program: process.execPath,
      argv: [executable, JSON.stringify({ scenario: model.slice('contract-'.length), ...input })],
      inheritNames: ['SystemRoot', 'PATH', 'TEMP', 'TMP'],
    };
  },
};
const hostTest = process.platform === 'win32' && !runnerSupported ? test.skip : test;

test('a snapshot without a frozen command never starts the current driver', async (t) => {
  const { root, store, executor } = fixture(t, codex, 'file');
  const task = store.createTask({ goal: '旧工作', repository_path: root, workspace_mode: 'local' });
  const { run } = store.startRealRun(task.id, randomUUID(), {
    profile_id: neutral.id,
    model: 'fixture',
    workspace_path: root,
  });
  const boundary = t.mock.method(executor, 'executeBoundary', () => assert.fail('unexpected launch'));
  executor.launch(run);
  await waitForFixture(() => store.getRun(run.id).state !== 'running', 5000, 'incomplete snapshot');
  assert.equal(boundary.mock.callCount(), 0);
  assert.equal(store.getRun(run.id).state, 'interrupted');
  assert.equal(store.resourceLock().run_id, run.id);
});

function fixture(t, driver, scenario) {
  const root = mkdtempSync(join(tmpdir(), 'workos-driver-'));
  const store = new Store(join(root, 'work.sqlite'));
  const helper = resolve('tools/node-runner.mjs');
  const executable = fileURLToPath(
    new URL(
      driver === codex ? './fixtures/codex-app-server.mjs' : './fixtures/neutral-work-driver.mjs',
      import.meta.url,
    ),
  );
  const profile = { model: 'contract-' + scenario, executable, helper, helper_revision: sha256File(helper) };
  const runs = join(root, 'runs');
  const executor = new RealExecutor(store, runs, profile, root, () => 'fixture', undefined, driver);
  const work = new WorkService(store, {}, executor, {
    canRun: () => true,
    canReview: (run) => run.input_snapshot.execution?.review_identity === 'fixture',
    examples: [],
  });
  t.after(async () => {
    await executor.close();
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const settle = async (id) => {
    await waitForFixture(
      () => store.getRun(id).state !== 'running',
      fixturePipelineBudget({ review: true }),
      'driver ' + scenario,
    );
    assert.equal(store.resourceLock(), null);
    return store.getRun(id);
  };
  return { store, root, runs, work, executor, settle };
}

function protocol(workspace, driver, runId) {
  const calls = readFileSync(join(workspace, '..', 'rpc.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse);
  if (driver === codex) {
    assert.equal(calls.filter((c) => c.method === 'thread/start').length, 1);
    const turns = calls.filter((c) => c.method === 'turn/start');
    assert.equal(turns.length, 1);
    assert.match(JSON.stringify(turns[0].params.input), /合成行程/);
    return calls.filter((c) => c.result).map(({ id, result }) => [id, result]);
  }
  assert.equal(calls.filter((c) => c.prompt).length, 1);
  assert.match(calls[0].prompt, /合成行程/);
  return calls.slice(1).map(({ id, runId: replyRun, ...reply }) => {
    assert.equal(replyRun, runId);
    return [id, reply];
  });
}

function checkReplies(replies, driver) {
  const expected =
    driver === codex
      ? [
          [2, { answers: { short: { answers: ['100'] } } }],
          ['approve', { decision: 'decline' }],
          ['site', { answers: { where: { answers: ['室内'] }, when: { answers: ['19:00'] } } }],
        ]
      : [
          ['count', { answers: ['100'] }],
          ['permission', { decision: 'decline' }],
          ['site', { answers: ['室内', '19:00'] }],
        ];
  assert.equal(replies.length, expected.length);
  assert.deepEqual(new Map(replies), new Map(expected));
}

async function answer(t, { executor, store, work }, detail, scenario) {
  const { interactions } = executor;
  const runId = detail.current.id;
  const workId = detail.work.id;
  const requests = await waitForFixture(
    () => {
      const view = interactions.view(runId);
      return view?.requests.length === 3 && view.requests;
    },
    30000,
    'two questions and a permission',
  );
  const [site, count, permit] = requests;
  assert.deepEqual(
    requests.map((r) => [r.kind, r.blocking]),
    [
      ['question', true],
      ['question', false],
      ['permission', true],
    ],
  );
  const reply = { runId, id: count.id, answers: ['100'] };
  const send = (data) => interactions.respond(workId, data);
  assert.throws(() => send({ ...reply, runId: 'another-run' }), { code: 'INTERACTION_CLOSED' });
  assert.throws(() => send({ runId, id: permit.id, decision: 'allow' }), { code: 'INVALID_INPUT' });
  if (scenario === 'disconnect') {
    interactions.close(runId);
    assert.throws(() => send(reply), { code: 'INTERACTION_CLOSED' });
    return;
  }
  send(reply);
  send(reply);
  assert.throws(() => send({ ...reply, answers: ['200'] }), { code: 'INTERACTION_CLOSED' });
  send({ runId, id: permit.id, decision: 'decline' });
  const last = { runId, id: site.id, answers: ['室内', '19:00'] };
  if (scenario !== 'late-cancel') return send(last);

  const socket = interactions.active.socket;
  socket.cork();
  try {
    send(last);
    const stop = t.mock.method(executor.active.child.stdin, 'write', () => true, { times: 1 });
    t.mock.method(interactions, 'close', () => {}, { times: 1 });
    await work.change(workId, 'cancel', { runId, requestId: randomUUID(), packageHash: null });
    assert.equal(stop.mock.calls[0].arguments[0], 'cancel\n');
    assert.equal(store.resourceLock().run_id, runId);
    assert.equal(workAnswer(store.getRunEvidence(runId).output), '');
  } finally {
    socket.uncork();
  }
}

for (const driver of [codex, neutral]) {
  for (const scenario of [
    'fragments',
    'file',
    'empty',
    'questions',
    'disconnect',
    'cancel',
    'late-cancel',
    'close-error',
  ]) {
    hostTest(driver.name + ' ordinary work: ' + scenario, async (t) => {
      const model = ['disconnect', 'late-cancel'].includes(scenario) ? 'questions' : scenario;
      const host = fixture(t, driver, model);
      const { store, runs, work, executor, settle } = host;
      const stages = t.mock.method(executor, 'executeBoundary');
      const input = { mode: 'codex', instruction: '合成行程', requestId: randomUUID() };
      if (scenario === 'cancel') {
        const boundary = executor.executeBoundary.bind(executor);
        executor.executeBoundary = async (run, command) => {
          const completed = await boundary(run, command);
          if (command.stage === 'agent') {
            assert.equal(completed.terminal.exit_code, 0);
            assert.equal(store.resourceLock().run_id, run.id);
            executor.cancel(run.id);
          }
          return completed;
        };
      }
      const first = await work.create(input);
      const runId = first.current.id;
      const id = first.work.id;
      const execution = store.getRun(runId).input_snapshot.execution;
      assert.equal(execution.profile_id, driver.id);
      assert.equal((await work.create(input)).current.id, runId);
      if (model === 'questions') await answer(t, host, first, scenario);
      const run = await settle(runId);
      const view = await work.detail(id);
      const state =
        {
          empty: 'failed',
          disconnect: 'failed',
          cancel: 'cancelled',
          'late-cancel': 'cancelled',
          'close-error': 'failed',
        }[scenario] ?? 'ready';
      assert.equal(view.current.state, state, run.terminal_reason);
      assert.equal((await work.create(input)).current.id, runId);
      assert.equal(store.listRuns().length, 1);
      assert.equal(stages.mock.calls.filter((c) => c.arguments[1].stage === 'agent').length, 1);
      const { snapshot, trace } = await work.handoff(id, runId);
      assert.equal(snapshot.attemptNumber, 1);
      assert.equal(snapshot.state, state);
      if (model === 'questions') {
        const closed = trace
          .filter((e) => e.kind.endsWith('.closed'))
          .map((e) => e.outcome)
          .sort();
        assert.deepEqual(
          closed,
          scenario === 'disconnect' ? ['expired', 'expired', 'expired'] : ['answered', 'answered', 'denied'],
        );
      }
      if (state !== 'ready') {
        if (scenario === 'late-cancel') {
          assert.equal(workAnswer(store.getRunEvidence(runId).output), 'hello');
          assert.deepEqual(store.artifacts(runId), []);
          checkReplies(protocol(execution.workspace_path, driver, runId), driver);
        }
        if (driver === neutral) assert.doesNotMatch(view.notice ?? '', /Codex/);
        assert.equal(view.result, null);
        assert.equal(view.packageHash, null);
        assert.deepEqual(view.actions, ['archive', 'revise']);
        assert.equal(store.getReviewDecision(runId), null);
        if (scenario === 'empty') assert.equal(run.terminal_reason, 'work_result_missing');
        return;
      }
      assert.deepEqual(view.actions, ['revise', 'reject', 'accept']);
      assert.equal(view.result.summary, scenario === 'fragments' ? '第一段\n\n第二段' : 'hello');
      assert.deepEqual(
        view.result.outputs,
        scenario === 'file'
          ? [{ name: 'trip.txt', mimeType: 'text/plain', base64: Buffer.from('day one').toString('base64') }]
          : [],
      );
      assert.ok(view.progress.some((step) => step.label.includes(driver.name)));
      if (scenario === 'fragments') assert.ok(view.progress.some((step) => step.label === '整理行程'));
      const replies = protocol(execution.workspace_path, driver, runId);
      if (scenario === 'questions') checkReplies(replies, driver);
      else assert.deepEqual(replies, []);
      if (scenario === 'file') {
        const change = { runId, packageHash: view.packageHash, requestId: randomUUID() };
        const accepted = await work.change(id, 'accept', change);
        assert.equal(accepted.current.state, 'accepted');
        assert.deepEqual(
          await work.change(id, 'download', { ...change, requestId: randomUUID() }),
          view.result,
        );
        const launches = t.mock.method(RealExecutor.prototype, 'launch');
        const reader = new RealExecutor(store, runs, null);
        const history = await new WorkService(store, {}, reader, {
          canRun: () => false,
          canReview: () => false,
          examples: [],
        }).detail(id);
        assert.deepEqual(history.result, view.result);
        assert.equal(history.current.state, 'accepted');
        assert.deepEqual(history.actions, ['archive']);
        assert.equal(launches.mock.callCount(), 0);
        if (driver === neutral) assert.doesNotMatch(JSON.stringify(history.progress), /Codex/);
        assert.equal(store.listRuns().length, 1);
        await reader.close();
      }
    });
  }

  hostTest(driver.name + ' uses the selected local directory without an extra turn on replay', async (t) => {
    const { root, store, executor, settle } = fixture(t, driver, 'file');
    const folder = join(root, 'project');
    mkdirSync(folder);
    writeFileSync(join(folder, 'existing.txt'), 'keep');
    const task = store.createTask({ goal: '合成行程', repository_path: folder, workspace_mode: 'local' });
    const key = randomUUID();
    const { run } = await executor.start(task.id, key);
    assert.equal(run.input_snapshot.execution.profile_id, driver.id);
    assert.equal((await executor.start(task.id, key)).replay, true);
    assert.equal((await settle(run.id)).state, 'succeeded');
    assert.equal(readFileSync(join(folder, 'trip.txt'), 'utf8'), 'day one');
    assert.equal(readFileSync(join(folder, 'existing.txt'), 'utf8'), 'keep');
    assert.equal(store.listRuns().length, 1);
    assert.deepEqual(protocol(folder, driver, run.id), []);
  });
}
