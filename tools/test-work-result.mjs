import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { Store } from '../apps/server/dist/store.js';
import { RealExecutor } from '../apps/server/dist/real-executor.js';
import { WorkService } from '../apps/server/dist/work-service.js';
import { sha256File } from '../apps/server/dist/execution-profile.js';
import { fixturePipelineBudget, waitForFixture } from './verify-verification.mjs';

function fixture(t, program) {
  const root = mkdtempSync(join(tmpdir(), 'workos-g1-work-'));
  const helper = resolve('tools/node-runner.mjs');
  const store = new Store(join(root, 'work.sqlite'));
  const profile = {
    model: 'fixture',
    executable: process.execPath,
    helper,
    helper_revision: sha256File(helper),
    source_identity: 'local-only',
  };
  const executor = new RealExecutor(store, join(root, 'runs'), profile, root, () => profile.source_identity);
  t.after(async () => {
    await executor.close();
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const boundary = executor.executeBoundary.bind(executor);
  executor.executeBoundary = (run, command) =>
    boundary(
      run,
      command.stage === 'agent'
        ? { ...command, program: process.execPath, argv: ['-e', program(run)], timeout: 10000 }
        : command,
    );
  const taskId = 'work_' + randomUUID();
  store.insertTask(taskId, { goal: '制作卡片', work: { mode: 'codex', instruction: '制作卡片' } });
  async function execute(instruction, parentRunId) {
    store.db
      .prepare(
        "UPDATE tasks SET revision=revision+1,input_json=json_set(input_json,'$.work',json(?)) WHERE id=?",
      )
      .run(JSON.stringify({ mode: 'codex', instruction, parentRunId }), taskId);
    const { run } = await executor.start(taskId, randomUUID(), {
      verify: true,
      expected_task_revision: store.getTask(taskId).revision,
    });
    assert.ok(!('repository_path' in run.input_snapshot.task));
    assert.ok(!('verification_draft' in run.input_snapshot.task));
    assert.ok(run.input_snapshot.verification);
    await waitForFixture(
      () => store.getRun(run.id).state !== 'running',
      fixturePipelineBudget({ review: true }),
      'work output',
    );
    return store.getRun(run.id);
  }
  const decide = async (run, decision) => {
    const pkg = store.artifacts(run.id).find((item) => item.type === 'change_package');
    await executor.review(run.id, {
      decision,
      request_id: randomUUID(),
      package_id: pkg.id,
      package_sha256: pkg.sha256,
      note: '',
    });
  };
  return { root, store, executor, execute, decide };
}

test('input materials stay outside the delivered files and reach the actual work process', async (t) => {
  const { store, executor } = fixture(t, (run) => {
    const directory = join(run.input_snapshot.execution.workspace_path, '..');
    assert.match(readFileSync(join(directory, 'instruction.txt'), 'utf8'), /\.\.\/materials\/预算\.txt/);
    return [
      'const fs=require("node:fs");',
      'const input=fs.readFileSync("../materials/预算.txt","utf8");',
      'require("node:assert/strict").equal(input,"上限五百元");',
      'fs.writeFileSync("plan.txt",input+"，含雨天预案");',
      'console.log(JSON.stringify({type:"answer",text:"完成"}))',
    ].join('');
  });
  const work = new WorkService(store, {}, executor, {
    canRun: () => true,
    canReview: (run) => run.input_snapshot.execution?.review_identity === 'local-only',
    examples: [],
  });
  const input = {
    mode: 'codex',
    requestId: randomUUID(),
    instruction: '按材料拟定预算',
    materials: [
      { name: '预算.txt', mimeType: 'text/plain', base64: Buffer.from('上限五百元').toString('base64') },
    ],
  };
  const first = await work.create(input);
  const run = first.current.id;
  await waitForFixture(
    () => store.getRun(run).state !== 'running',
    fixturePipelineBudget({ review: true }),
    'material use',
  );
  const detail = await work.detail(first.work.id);
  assert.equal(detail.current.state, 'ready', store.getRun(run).terminal_reason);
  assert.equal((await work.create(input)).current.id, run);
  const files = detail.result.outputs;
  assert.deepEqual(
    files.map((file) => file.name),
    ['plan.txt'],
  );
  assert.equal(Buffer.from(files[0].base64, 'base64').toString(), '上限五百元，含雨天预案');
});

test('separate tasks can wait for review together but cannot run during each other’s checks', async (t) => {
  const { store, executor } = fixture(
    t,
    (run) =>
      'console.log(JSON.stringify({type:"answer",text:' +
      JSON.stringify(run.input_snapshot.task.goal) +
      '}))',
  );
  const work = new WorkService(store, {}, executor, {
    canRun: () => true,
    canReview: (run) => run.input_snapshot.execution?.review_identity === 'local-only',
    examples: [],
  });
  const start = (instruction) => work.create({ mode: 'codex', instruction, requestId: randomUUID() });
  const ready = async ({ current, work: summary }) => {
    await waitForFixture(
      () => store.getRun(current.id).state !== 'running',
      fixturePipelineBudget({ review: true }),
      'work review',
    );
    const detail = await work.detail(summary.id);
    assert.equal(detail.current.state, 'ready', store.getRun(current.id).terminal_reason);
    return detail;
  };
  const first = await ready(await start('第一项'));
  assert.equal(work.list().busy, false);
  const pending = await start('第二项');
  const request = { runId: first.current.id, packageHash: first.packageHash, requestId: randomUUID() };
  const busy = await work.detail(first.work.id);
  assert.equal(busy.result.summary, '第一项');
  assert.deepEqual(busy.actions, []);
  await assert.rejects(work.change(first.work.id, 'accept', request), { code: 'WORK_ACTION_UNAVAILABLE' });
  assert.equal(store.getReviewDecision(first.current.id), null);
  const second = await ready(pending);
  assert.equal(work.list().works.filter((w) => w.state === 'ready').length, 2);
  const [accepted, competing] = await Promise.allSettled([
    work.change(first.work.id, 'accept', request),
    (async () => {
      await waitForFixture(() => store.resourceLock()?.run_id === first.current.id, 10000, 'acceptance lock');
      assert.throws(() => store.reservePreparation(second.work.id, randomUUID()), { code: 'RESOURCE_HELD' });
    })(),
  ]);
  if (accepted.status === 'rejected') throw accepted.reason;
  if (competing.status === 'rejected') throw competing.reason;
  assert.equal(accepted.value.current.state, 'accepted');
  assert.equal((await work.detail(second.work.id)).current.state, 'ready');
  const demo = store.createTask({
    goal: '模拟',
    definition_of_done: ['验证'],
    repository_path: '/fixture',
    verification_draft: { command: 'fixture', timeout_seconds: 20 },
  });
  const { run } = store.startRun(demo.id, {
    execution_mode: 'mock',
    scenario: 'success',
    request_id: randomUUID(),
  });
  assert.deepEqual((await executor.reviewContext(second.current.id)).actions, []);
  for (const cleanup of [true, false])
    await assert.rejects(async () => executor.delivery(first.current.id, cleanup), { code: 'BUSY' });
  store.finishRun(run.id, 'succeeded', 'complete', 'fixture');
  await work.change(second.work.id, 'accept', {
    runId: second.current.id,
    packageHash: second.packageHash,
    requestId: randomUUID(),
  });
  for (const detail of [first, second]) {
    const proof = store.getReviewDecision(detail.current.id);
    assert.equal(proof.decision, 'accept');
    assert.equal(proof.change_package_sha256, detail.packageHash);
  }
});

test('a pure answer is sealed and readable after cleanup, and corruption stops delivery', async (t) => {
  const { root, store, executor, execute, decide } = fixture(
    t,
    () => 'console.log(JSON.stringify({type:"answer",text:"周六去看海。"}))',
  );
  const run = await execute('制作卡片');
  assert.equal(run.state, 'waiting_review', run.terminal_reason);
  const expected = { summary: '周六去看海。', outputs: [] };
  const snapshot = executor.inspectWork(run);
  assert.deepEqual(snapshot.result, expected);
  assert.equal(snapshot.check, 'passed');
  assert.equal(snapshot.cleaned, false);
  assert.ok(snapshot.progress.some((step) => step.label.includes('最终回答')));
  await decide(run, 'accept');
  await executor.delivery(run.id, true);
  const cleaned = executor.inspectWork(store.getRun(run.id));
  assert.equal(cleaned.cleaned, true);
  assert.deepEqual(cleaned.result, expected);
  const log = store.artifacts(run.id).find((a) => a.type === 'agent_log');
  const path = join(root, 'runs', 'artifacts', log.content_location);
  const bytes = readFileSync(path);
  bytes[0] ^= 1;
  writeFileSync(path, bytes);
  assert.equal(executor.inspectWork(store.getRun(run.id)).result, null);
  await assert.rejects(executor.delivery(run.id), { code: 'EVIDENCE_INVALID' });
  assert.equal(store.getReviewDecision(run.id).decision, 'accept');
});

test('revision starts in a separate directory with the prior text and files, preserving the previous package', async (t) => {
  const { executor, execute, decide } = fixture(t, (run) => {
    if (!run.input_snapshot.task.work.parentRunId)
      return 'require("node:fs").writeFileSync("day.txt","first");console.log(JSON.stringify({type:"answer",text:"第一版"}))';
    const prompt = readFileSync(
      join(run.input_snapshot.execution.workspace_path, '..', 'instruction.txt'),
      'utf8',
    );
    assert.match(prompt, /第一版/);
    assert.match(prompt, /修改时间/);
    return 'const fs=require("node:fs");require("node:assert/strict").equal(fs.readFileSync("day.txt","utf8"),"first");fs.writeFileSync("day.txt","updated");console.log(JSON.stringify({type:"answer",text:"第二版"}))';
  });
  const first = await execute('制作卡片');
  assert.equal(first.state, 'waiting_review', first.terminal_reason);
  const original = executor.inspectWork(first).result;
  await decide(first, 'reject');
  const later = await execute('修改时间', first.id);
  assert.equal(later.state, 'waiting_review', later.terminal_reason);
  assert.notEqual(
    first.input_snapshot.execution.workspace_path,
    later.input_snapshot.execution.workspace_path,
  );
  const result = executor.inspectWork(later).result;
  assert.equal(result.summary, '第二版');
  assert.equal(Buffer.from(result.outputs[0].base64, 'base64').toString(), 'updated');
  assert.deepEqual(executor.inspectWork(first).result, original);
  await decide(later, 'accept');
});

test('silent exit with no file cannot become a result', async (t) => {
  const { store, execute } = fixture(t, () => 'console.log(JSON.stringify({type:"turn.completed"}))');
  const run = await execute('制作卡片');
  assert.equal(run.state, 'failed');
  assert.equal(run.terminal_reason, 'work_result_missing');
  assert.equal(store.resourceLock(), null);
  assert.equal(store.artifacts(run.id).length, 0);
});
