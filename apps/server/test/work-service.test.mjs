import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ApiError } from '../dist/contracts.js';
import { MockExecutor } from '../dist/mock-executor.js';
import { Store } from '../dist/store.js';
import { deliveryState, WorkExecution } from '../dist/work-execution.js';
import { WorkService } from '../dist/work-service.js';
import { WorkStore } from '../dist/work-store.js';
import { workPrompt } from '../dist/work-output.js';

function fixture(t, options = {}, executor = () => ({})) {
  const directory = mkdtempSync(join(tmpdir(), 'work-service-'));
  let store;
  let mock;
  function reopen(policy = options) {
    mock?.close();
    store?.close();
    store = new Store(join(directory, 'db.sqlite'));
    store.recoverInterrupted();
    mock = new MockExecutor(store, 1);
    return {
      store,
      work: new WorkService(store, mock, executor(store), {
        canRun: () => false,
        examples: [],
        demoResult: (instruction, revisions) => ({
          summary: [instruction, ...revisions].join(' / '),
          outputs: [],
        }),
        demoSteps: () => ['准备演示', '生成演示', '演示就绪'],
        ...policy,
      }),
    };
  }
  t.after(() => {
    mock?.close();
    store?.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { reopen };
}

function change(current, options = {}) {
  return { runId: current.id, requestId: randomUUID(), packageHash: null, ...options };
}

async function settled(work, id) {
  for (let tries = 0; tries < 100; tries += 1) {
    const value = await work.detail(id);
    if (value.current.state !== 'running') return value;
    await delay(5);
  }
  assert.fail('work did not finish');
}

test('W2 W6 W8 demo versions and decisions survive reopening and requests replay without changing history', async (t) => {
  const { reopen } = fixture(t);
  let { work, store } = reopen();
  const input = { mode: 'demo', instruction: '  拟一份周末行程  ', requestId: randomUUID() };
  const [first, repeated] = await Promise.all([work.create(input), work.create(input)]);
  const id = first.work.id;
  assert.equal(repeated.current.id, first.current.id);
  await assert.rejects(work.create({ ...input, instruction: '不同要求' }), { code: 'IDEMPOTENCY_CONFLICT' });
  const initial = await settled(work, id);
  assert.equal(initial.result.summary, '拟一份周末行程');
  assert.equal(initial.progress.filter((step) => step.status === 'complete').length, 3);

  const revision = change(initial.current, { instruction: '留出休息时间' });
  const second = await work.change(id, 'revise', revision);
  await assert.rejects(work.change(id, 'accept', change(initial.current)), { code: 'STALE_WORK_ATTEMPT' });
  const updated = await settled(work, id);
  assert.deepEqual(
    updated.history.map((attempt) => attempt.state),
    ['retained', 'ready'],
  );
  assert.equal(updated.result.summary, '拟一份周末行程 / 留出休息时间');
  assert.equal(second.current.id, updated.current.id);
  assert.equal((await work.change(id, 'revise', revision)).current.id, second.current.id);
  const accept = change(updated.current);
  await work.change(id, 'accept', accept);
  await work.change(id, 'archive', change(updated.current));

  ({ work, store } = reopen());
  const current = await work.detail(id);
  assert.equal(current.current.state, 'accepted');
  assert.equal(current.history[0].state, 'retained');
  assert.ok(current.work.archivedAt);
  assert.equal(store.getReviewDecision(current.current.id), null);
  assert.notEqual(store.getTask(id).state, 'done');
  assert.equal((await work.detail(id, first.current.id)).result.summary, '拟一份周末行程');
  assert.equal((await work.change(id, 'accept', accept)).current.state, 'accepted');
  const restored = await work.change(id, 'restore', change(current.current));
  assert.equal(restored.work.archivedAt, null);
  assert.deepEqual(restored.history, current.history);
  assert.deepEqual(await work.change(id, 'download', change(current.current)), updated.result);
});

test('W6 legacy demo revisions remain rejected while new requests preserve drafts', async (t) => {
  const { reopen } = fixture(t);
  const { work, store } = reopen();
  const first = await work.create({ mode: 'demo', instruction: '画一只猫', requestId: randomUUID() });
  const id = first.work.id;
  await settled(work, id);
  store.db
    .prepare(
      `INSERT INTO work_requests(request_id, operation_id, task_id, action, target_run_id, input_json, completed_at)
       VALUES (?,?,?,'revise',?,?,?)`,
    )
    .run(randomUUID(), randomUUID(), id, first.current.id, '{}', 'before');
  assert.throws(() => store.db.exec('UPDATE work_requests SET retain_prior=1'), /immutable/);
  const restored = reopen().work;
  assert.equal((await restored.detail(id)).current.state, 'rejected');
  const second = await restored.change(id, 'revise', change(first.current, { instruction: '画两只猫' }));
  await settled(restored, id);
  await restored.change(id, 'revise', change(second.current, { instruction: '画三只猫' }));
  const final = await settled(restored, id);
  assert.deepEqual(
    final.history.map((entry) => entry.state),
    ['rejected', 'retained', 'ready'],
  );
  await restored.change(id, 'reject', change(final.current));
  assert.equal((await restored.detail(id)).current.state, 'rejected');
});

test('W1 W2 identical goals are separate work unless the original request is replayed', async (t) => {
  const { work } = fixture(t).reopen();
  const input = { mode: 'demo', instruction: '给邻居写一封周末换书会邀请', requestId: randomUUID() };
  await assert.rejects(work.create({ ...input, instruction: '  ' }), { code: 'INVALID_INPUT' });
  const first = await work.create(input);
  await settled(work, first.work.id);
  const second = await work.create({ ...input, requestId: randomUUID() });
  assert.notEqual(second.work.id, first.work.id);
  assert.notEqual(second.current.id, first.current.id);
  assert.equal((await work.create(input)).current.id, first.current.id);
  assert.equal(work.list().works.length, 2);
});

test('text material retains the selected work, version and submission across retries and reopening', async (t) => {
  const { reopen } = fixture(t);
  let { work, store } = reopen();
  const quote = async () => {
    const first = await work.create({
      mode: 'demo',
      instruction: '场租 800 元。请通知采购。',
      requestId: randomUUID(),
    });
    const { result } = await settled(work, first.work.id);
    return {
      workId: first.work.id,
      attemptId: first.current.id,
      project: '',
      sha256: createHash('sha256').update(result.summary).digest('hex'),
    };
  };
  const a = await quote();
  const b = await quote();
  assert.equal(a.sha256, b.sha256);
  await work.change(b.workId, 'revise', change({ id: b.attemptId }, { instruction: '改为 950 元' }));
  await settled(work, b.workId);
  const data = { mode: 'demo', requestId: randomUUID(), instruction: '另计交通', textSource: b };
  const [first, replay] = await Promise.all([work.create(data), work.create(data)]);
  const id = first.work.id;
  assert.equal(first.current.id, replay.current.id);
  await settled(work, id);
  ({ work, store } = reopen());
  const history = await work.create(data);
  assert.equal(history.current.id, first.current.id);
  assert.equal(history.current.instruction, data.instruction);
  assert.equal(history.result.summary, data.instruction);
  assert.deepEqual(history.textMaterial, { delivery: 'not_provided', source: { ...b, version: 1 } });
  const started = { status: 'started', workId: id, attemptId: first.current.id };
  assert.deepEqual(work.textSubmission(data.requestId), { ...started, source: { ...b, version: 1 } });
  assert.equal(store.listRuns(id).length, 1);
  await assert.rejects(work.create({ ...data, textSource: a }), { code: 'IDEMPOTENCY_CONFLICT' });
  const body = t.mock.method(WorkStore.prototype, 'demoResult');
  const trace = work.trace(id);
  assert.deepEqual(trace.textMaterial, history.textMaterial);
  assert.deepEqual(
    trace.links.map((link) => link.kind),
    ['requestedBy', 'selectedFrom'],
  );
  assert.equal(trace.links[0].requestId, data.requestId);
  assert.equal(trace.links[1].workId, b.workId);
  assert.equal(trace.links[1].attemptId, b.attemptId);
  assert.equal(body.mock.callCount(), 0);
  assert.doesNotMatch(JSON.stringify(await work.handoff(id, first.current.id)), new RegExp(b.workId));
  await work.organization.update(b.workId, {
    project: '其他项目',
    revision: 0,
    parentId: null,
    tags: [],
    directories: [],
  });
  const hidden = await work.create(data);
  assert.deepEqual(work.textSubmission(data.requestId), started);
  assert.deepEqual(hidden.textMaterial, { delivery: 'not_provided' });
  const redacted = work.trace(id);
  assert.equal(redacted.unavailable, 1);
  assert.doesNotMatch(
    JSON.stringify([hidden, redacted]),
    new RegExp([b.workId, b.attemptId, b.sha256, '采购'].join('|')),
  );
  assert.equal(store.listRuns(id).length, 1);
  const next = await work.change(id, 'revise', change(first.current, { instruction: '核对交通' }));
  assert.equal(next.textMaterial, undefined);
  assert.equal(work.trace(id).textMaterial, undefined);
  assert.equal((await work.detail(id, first.current.id)).textMaterial.delivery, 'not_provided');
});

test('text material refuses a forged source, wrong project or edited content before starting', async (t) => {
  const { work, store } = fixture(t).reopen();
  const { work: origin, current } = await work.create({
    mode: 'demo',
    requestId: randomUUID(),
    instruction: '原报价',
  });
  const first = await settled(work, origin.id);
  const source = {
    workId: origin.id,
    attemptId: current.id,
    project: '',
    sha256: createHash('sha256').update('原报价').digest('hex'),
  };
  assert.equal(first.textMaterial, undefined);
  const create = (extra) =>
    work.create({
      mode: 'demo',
      requestId: randomUUID(),
      instruction: '另计交通',
      textSource: { ...source, ...extra },
    });
  for (const extra of [{ summary: '新报价' }, { version: 2 }, { delivery: 'provided' }, { sha256: '' }])
    await assert.rejects(create(extra), { code: 'INVALID_INPUT' });
  for (const extra of [
    { workId: randomUUID() },
    { attemptId: randomUUID() },
    { project: '读书会' },
    { sha256: '0'.repeat(64) },
  ])
    await assert.rejects(create(extra), { code: 'TEXT_SOURCE_UNAVAILABLE' });
  await work.organization.update(origin.id, {
    project: '读书会',
    revision: 0,
    parentId: null,
    tags: [],
    directories: [],
  });
  await assert.rejects(create({}), { code: 'TEXT_SOURCE_UNAVAILABLE' });
  assert.equal(store.listRuns().length, 1);
  const selected = await create({ project: '读书会' });
  assert.equal(work.organization.get(selected.work.id).project, '读书会');
  const requestId = work.trace(selected.work.id).links[0].requestId;
  await work.organization.update(selected.work.id, {
    ...work.organization.get(selected.work.id),
    project: '其他项目',
  });
  assert.deepEqual(work.textSubmission(requestId), {
    status: 'started',
    workId: selected.work.id,
    attemptId: selected.current.id,
  });
});

test('text material and a practice must share a project before creating work', async (t) => {
  const { work, store } = fixture(t).reopen();
  async function accepted(instruction, project) {
    const { work: origin, current } = await work.create({ mode: 'demo', instruction, requestId: randomUUID() });
    await settled(work, origin.id);
    await work.organization.update(origin.id, { project, revision: 0, parentId: null, tags: [], directories: [] });
    await work.change(origin.id, 'accept', change(current));
    const { version: _version, ...source } = work.textSource(origin.id, current.id);
    return source;
  }
  const budget = await accepted('绿厅预算', '绿厅');
  const quote = await accepted('蓝厅报价', '蓝厅');
  const { choices: [practice] } = work.practices.update(budget.workId, {
    action: 'save', runId: budget.attemptId, text: '单列税项',
  });
  const input = { mode: 'demo', instruction: '新预算要点', requestId: randomUUID(), practiceId: practice.id };
  await assert.rejects(work.create({ ...input, textSource: quote }), {
    status: 409,
    code: 'PRACTICE_PROJECT_MISMATCH',
    message: /项目不同.*移除做法.*移除.*材料/,
  });
  assert.equal(store.listRuns().length, 2);
  assert.equal(work.list().works.length, 2);
  const created = await work.create({ ...input, textSource: budget });
  assert.equal(created.current.practice.id, practice.id);
  assert.equal(created.textMaterial.source.workId, budget.workId);
});

test('W4 W7 empty or malformed saved results cannot be accepted, downloaded or reused', async (t) => {
  for (const result of [
    { summary: ' \n ', outputs: [] },
    { summary: '缺字段' },
    { summary: '', outputs: [null] },
    { summary: '', outputs: [{ name: '邀请.txt', mimeType: 'text/plain', base64: '?' }] },
  ]) {
    const { work } = fixture(t, { demoResult: () => result }).reopen();
    const { work: item } = await work.create({ mode: 'demo', instruction: '邀请', requestId: randomUUID() });
    const detail = await settled(work, item.id);
    assert.equal(detail.result, null);
    assert.ok(detail.notice);
    for (const action of ['accept', 'download', 'revise']) {
      assert.ok(!detail.actions.includes(action));
      const options = action === 'revise' ? { instruction: '继续' } : {};
      await assert.rejects(work.change(item.id, action, change(detail.current, options)), {
        code: 'WORK_ACTION_UNAVAILABLE',
      });
    }
  }
});

test('long work titles keep distinct endings and never split a grapheme', async (t) => {
  const { work } = fixture(t).reopen();
  const prefix = '导'.repeat(51) + '👩‍💻' + '览'.repeat(23) + '🍎';
  for (const area of ['北区', '南区']) {
    const instruction = prefix + '👨‍👩‍👦' + '图'.repeat(24) + area;
    const { id, title } = (await work.create({ mode: 'demo', instruction, requestId: randomUUID() })).work;
    assert.ok(title.length <= 80);
    assert.ok(title.startsWith('导') && title.endsWith(area));
    const [head, tail] = title.split('…');
    const parts = Array.from(new Intl.Segmenter().segment(instruction), (part) => part.index);
    assert.ok(parts.includes(head.length) && parts.includes(instruction.length - tail.length));
    assert.equal((await settled(work, id)).current.instruction, instruction);
    assert.equal(work.list().works.find((item) => item.id === id).title, title);
  }
});

test('long work titles keep complete prices or omit the whole number, including in distinguishing excerpts', async (t) => {
  const { work } = fixture(t).reopen();
  async function create(instruction) {
    const { work: item } = await work.create({ mode: 'demo', instruction, requestId: randomUUID() });
    await settled(work, item.id);
    assert.ok(item.title.length <= 80);
    return item;
  }
  const quote = await create(
    '社区读书会春季活动报价单，礼品采购，数量十二箱，请确认报价总额及运费是否计入总额后再安排付款。\n' +
      '松果供应社报价 3200 元，不含运费。\n本报价仅用于本次采购预算初审。',
  );
  assert.match(quote.title, /松果供应社报价 3200 元/);
  for (const amount of ['3,200.50 元', '３，２００．５０ 元', '￥ 3,200.50 元']) {
    const head = await create('甲'.repeat(49) + amount + '尾'.repeat(60));
    const tail = await create('首'.repeat(60) + amount + '乙'.repeat(21));
    assert.ok(head.title.includes(amount), head.title);
    assert.ok(tail.title.includes(amount), tail.title);
  }
  const huge = await create('预算' + '9'.repeat(100) + ' 元，含运费');
  assert.doesNotMatch(huge.title, /9|元/);

  for (const amount of ['3,200.50 元', '3,600.50 元']) {
    const item = await create('预算'.repeat(40) + amount + '含运费'.repeat(20));
    assert.doesNotMatch(item.title, /\d/);
  }
  const hints = work
    .list()
    .works.filter((item) => item.title.startsWith('预算预'))
    .map((item) => item.distinction);
  assert.equal(hints.length, 2);
  assert.ok(hints.some((hint) => hint.includes('3,200.50 元')));
  assert.ok(hints.some((hint) => hint.includes('3,600.50 元')));
});

test('only colliding summaries carry a short distinguishing excerpt or a stable number', async (t) => {
  const { reopen } = fixture(t);
  let { work } = reopen();
  async function create(instruction) {
    const value = await work.create({ mode: 'demo', instruction, requestId: randomUUID() });
    return settled(work, value.work.id);
  }
  const plan = (hall) => '导览计划' + '展览'.repeat(30) + hall + '活动安排'.repeat(10);
  const east = await create(plan('东馆'));
  assert.deepEqual(work.list().works, [east.work]);
  const west = await create(plan('西馆'));
  const first = await create('重复会议记录');
  const second = await create('重复会议记录');
  const hint = (value) => work.list().works.find((row) => row.id === value.work.id).distinction;
  assert.match(hint(east), /东馆/);
  assert.match(hint(west), /西馆/);
  assert.ok(hint(east).length <= 16);
  assert.equal(hint(first), '同名第 1 项');
  assert.equal(hint(second), '同名第 2 项');
  const composed = await create('Café');
  const decomposed = await create('Cafe\u0301');
  assert.equal(hint(composed), '同名第 1 项');
  assert.equal(hint(decomposed), '同名第 2 项');
  await work.change(first.work.id, 'accept', change(first.current));
  await work.change(first.work.id, 'archive', change(first.current));
  ({ work } = reopen());
  assert.equal(hint(first), '同名第 1 项');
  assert.equal(hint(second), '同名第 2 项');
  assert.equal((await work.detail(east.work.id)).current.instruction, plan('东馆'));
});

test('work summaries stay on the latest attempt even when timestamps tie and an older result is open', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const { work, store } = fixture(t).reopen();
  const original = await work.create({ mode: 'demo', instruction: '设计名片', requestId: randomUUID() });
  const id = original.work.id;
  const first = await settled(work, id);
  await work.change(id, 'accept', change(first.current));
  const revised = await work.change(id, 'revise', change(first.current, { instruction: '加入图标' }));
  const latest = await settled(work, id);
  assert.equal(latest.current.id, revised.current.id);
  const older = await work.detail(id, first.current.id);
  assert.deepEqual(
    older.history.map((item) => item.state),
    ['accepted', 'ready'],
  );
  assert.equal(older.current.state, 'accepted');
  assert.deepEqual(older.actions, ['download']);
  assert.equal(older.work.state, 'ready');
  assert.equal(older.work.latestRunId, revised.current.id);
  assert.deepEqual(work.list().works, [older.work]);

  const engineering = store.createTask({
    goal: '单独的代码任务',
    definition_of_done: ['只读样例'],
    repository_path: '/engineering-fixture',
    verification_draft: { command: 'echo fixture', timeout_seconds: 10 },
  });
  const { run } = store.startRun(engineering.id, {
    execution_mode: 'mock',
    scenario: 'success',
    request_id: randomUUID(),
  });
  assert.deepEqual(work.list(), { works: [older.work], examples: [], busy: true, activeWorkId: null });
  store.finishRun(run.id, 'succeeded', 'complete', 'fixture');
  t.mock.timers.tick(1000);
  const archived = await work.change(id, 'archive', change(latest.current));
  assert.equal(archived.work.archivedAt, new Date().toISOString());
  assert.equal(archived.work.updatedAt, archived.work.archivedAt);
  t.mock.timers.tick(1000);
  await work.change(id, 'download', change(first.current));
  assert.deepEqual(work.list().works, [archived.work]);
  const restored = await work.change(id, 'restore', change(latest.current));
  assert.equal(restored.work.archivedAt, null);
  assert.equal(restored.work.updatedAt, new Date().toISOString());
  assert.deepEqual(work.list().works, [restored.work]);
});

test('W1 W5 ordinary creation and revision persist the user intent without engineering placeholders', async (t) => {
  const { work, store } = fixture(t).reopen();
  const first = await work.create({ mode: 'demo', instruction: '整理周末行程', requestId: randomUUID() });
  const { id } = first.work;
  const readIntent = () =>
    JSON.parse(store.db.prepare('SELECT input_json FROM tasks WHERE id=?').get(id).input_json);
  assert.deepEqual(readIntent(), {
    goal: '整理周末行程',
    work: { mode: 'demo', instruction: '整理周末行程' },
  });
  await settled(work, id);
  const next = await work.change(id, 'revise', change(first.current, { instruction: '只保留上午' }));
  assert.deepEqual(readIntent(), {
    goal: '整理周末行程',
    work: { mode: 'demo', instruction: '只保留上午', parentRunId: first.current.id },
  });
  for (const attempt of [first.current, next.current]) {
    const { task } = store.getRun(attempt.id).input_snapshot;
    for (const key of ['repository_path', 'verification_draft', 'definition_of_done'])
      assert.equal(key in task, false);
  }
});

test('W5 a third request keeps a budget omitted in the last answer and can replace or clear it', async (t) => {
  const { reopen } = fixture(t, { demoResult: () => ({ summary: '周末读书会', outputs: [] }) });
  let { work, store } = reopen();
  const goal = '安排读书会';
  const first = await work.create({ mode: 'demo', instruction: goal, requestId: randomUUID() });
  const id = first.work.id;
  const revise = async (input) => {
    const latest = await settled(work, id);
    const next = await work.change(id, 'revise', change(latest.current, input));
    const snapshot = store.getRun(next.current.id).input_snapshot.task;
    return workPrompt(snapshot, latest.result.summary);
  };
  const budget = '后续预算不得超过五百元';
  await revise({ instruction: budget });
  const second = await settled(work, id);
  assert.equal(second.nextRequirements, budget);
  ({ work, store } = reopen());
  const third = await revise({ instruction: '增加雨天安排', once: true });
  for (const fragment of [goal, budget, '周末读书会', '增加雨天安排'])
    assert.ok(third.includes(fragment), fragment);
  assert.equal((await settled(work, id)).nextRequirements, budget);
  const fourth = await revise({ instruction: '安排茶歇', requirements: '预算改为三百元' });
  assert.match(fourth, /三百元/);
  assert.doesNotMatch(fourth, /五百元/);
  const last = await revise({ instruction: '替换地点', requirements: '', once: true });
  assert.doesNotMatch(last, /预算|茶歇/);
  const final = await settled(work, id);
  assert.equal(final.nextRequirements ?? '', '');
  assert.equal(final.history[2].requirements, budget);
  assert.equal(final.history[3].requirements, '预算改为三百元');
  assert.equal(store.getTask(id).goal, goal);
});

test('W5 W7 choose a readable earlier result from the newest attempt without changing that result', async (t) => {
  const { work, store } = fixture(t).reopen();
  const other = await work.create({ mode: 'demo', instruction: '其他工作', requestId: randomUUID() });
  await settled(work, other.work.id);
  const first = await work.create({ mode: 'demo', instruction: '换书会', requestId: randomUUID() });
  const id = first.work.id;
  const original = await settled(work, id);
  await work.change(id, 'accept', change(first.current));
  await work.change(id, 'revise', change(first.current, { instruction: '仅上午开场' }));
  const second = await settled(work, id);
  const request = change(second.current, {
    instruction: '增加书签',
    sourceRunId: first.current.id,
    requirements: '',
  });
  await assert.rejects(work.change(id, 'revise', { ...request, runId: first.current.id }), {
    code: 'STALE_WORK_ATTEMPT',
  });
  await assert.rejects(work.change(id, 'revise', { ...request, sourceRunId: other.current.id }), {
    code: 'INVALID_INPUT',
  });
  const read = WorkStore.prototype.demoResult;
  const damage = t.mock.method(WorkStore.prototype, 'demoResult', function (runId) {
    return runId === first.current.id ? null : read.call(this, runId);
  });
  await assert.rejects(work.change(id, 'revise', request), { code: 'INVALID_INPUT' });
  damage.mock.restore();
  assert.equal((await work.detail(id)).current.id, second.current.id);
  const third = await work.change(id, 'revise', request);
  const detail = await settled(work, id);
  assert.equal(detail.current.parentRunId, first.current.id);
  assert.equal(store.getRun(third.current.id).input_snapshot.task.work.parentRunId, first.current.id);
  assert.equal(detail.result.summary, '换书会 / 增加书签');
  assert.equal((await work.change(id, 'revise', request)).current.id, third.current.id);
  await assert.rejects(work.change(id, 'revise', { ...request, requirements: '改要求' }), {
    code: 'IDEMPOTENCY_CONFLICT',
  });
  await assert.rejects(work.change(id, 'revise', { ...request, sourceRunId: second.current.id }), {
    code: 'IDEMPOTENCY_CONFLICT',
  });
  const old = await work.detail(id, first.current.id);
  assert.equal(old.current.state, 'accepted');
  assert.deepEqual(old.result, original.result);
  assert.ok(!old.actions.includes('revise'));
});

test('W5 inherited text cannot be silently truncated or cause a partial revision', async (t) => {
  const { work } = fixture(t).reopen();
  const initial = await work.create({ mode: 'demo', instruction: '日程', requestId: randomUUID() });
  const id = initial.work.id;
  await settled(work, id);
  await work.change(
    id,
    'revise',
    change(initial.current, { instruction: '注意预算', requirements: '甲'.repeat(4000) }),
  );
  const latest = await settled(work, id);
  assert.ok(latest.nextRequirements.endsWith('注意预算'));
  const request = change(latest.current, { instruction: '更换地点' });
  await assert.rejects(work.change(id, 'revise', request), { code: 'INVALID_INPUT' });
  assert.equal((await work.detail(id)).history.length, 2);
  await work.change(id, 'revise', { ...request, requirements: '注意预算' });
  assert.equal((await work.detail(id)).current.requirements, '注意预算');
});

test('changing the demo templates cannot rewrite a saved result', async (t) => {
  let text = '第一版';
  const { reopen } = fixture(t, { demoResult: () => ({ summary: text, outputs: [] }) });
  const { work } = reopen();
  const created = await work.create({ mode: 'demo', instruction: '给我一份行程', requestId: randomUUID() });
  const detail = await settled(work, created.work.id);
  await work.change(created.work.id, 'accept', change(detail.current));
  text = '更新的模板';
  const again = await reopen().work.detail(created.work.id);
  assert.equal(again.result.summary, '第一版');
});

test('foreign attempts cannot be read or acted on, and an interrupted demo can be revised', async (t) => {
  const { reopen } = fixture(t);
  let { work } = reopen();
  const first = await work.create({ mode: 'demo', instruction: '行程', requestId: randomUUID() });
  await settled(work, first.work.id);
  const second = await work.create({ mode: 'demo', instruction: '菜单', requestId: randomUUID() });
  await assert.rejects(work.detail(second.work.id, first.current.id), { code: 'NOT_FOUND' });
  await assert.rejects(work.change(second.work.id, 'cancel', change(first.current)), { code: 'NOT_FOUND' });
  ({ work } = reopen());
  const recovered = await work.detail(second.work.id);
  assert.equal(recovered.current.state, 'interrupted');
  await work.change(second.work.id, 'revise', change(recovered.current, { instruction: '加一份素菜' }));
  const ready = await settled(work, second.work.id);
  assert.equal(ready.result.summary, '菜单 / 加一份素菜');
});

test('W5 a revision following cancellation and failure resumes from the most recent readable result', async (t) => {
  const { work, store } = fixture(t).reopen();
  const first = await work.create({ mode: 'demo', instruction: '设计一张卡片', requestId: randomUUID() });
  const id = first.work.id;
  await settled(work, id);
  const revised = await work.change(id, 'revise', change(first.current, { instruction: '先试红色' }));
  const cancelled = await work.change(id, 'cancel', change(revised.current));
  assert.equal(cancelled.current.state, 'cancelled');
  assert.equal(cancelled.result, null);
  const retry = await work.change(id, 'revise', change(cancelled.current, { instruction: '改为绿色' }));
  store.finishRun(retry.current.id, 'failed', 'agent', 'fixture');
  const started = await work.change(id, 'revise', change(retry.current, { instruction: '换成蓝色' }));
  const final = await settled(work, id);
  assert.equal(store.getRun(started.current.id).input_snapshot.task.work.parentRunId, first.current.id);
  assert.deepEqual(
    final.history.map((item) => item.state),
    ['retained', 'cancelled', 'failed', 'ready'],
  );
  assert.equal(final.result.summary, '设计一张卡片 / 换成蓝色');
});

test('W5 W7 revisions skip a damaged middle version and never replace its original decision', async (t) => {
  const { work, store } = fixture(t).reopen();
  const first = await work.create({ mode: 'demo', instruction: '换书会', requestId: randomUUID() });
  const id = first.work.id;
  await settled(work, id);
  const second = await work.change(id, 'revise', change(first.current, { instruction: '改到上午' }));
  await settled(work, id);
  await work.change(id, 'accept', change(second.current));
  const third = await work.change(id, 'revise', change(second.current, { instruction: '增加地点' }));
  store.finishRun(third.current.id, 'failed', 'agent', 'fixture');
  const read = WorkStore.prototype.demoResult;
  t.mock.method(WorkStore.prototype, 'demoResult', function (runId) {
    return runId === second.current.id ? { summary: ' ', outputs: [] } : read.call(this, runId);
  });
  const older = await work.detail(id, second.current.id);
  assert.equal(older.current.state, 'accepted');
  assert.equal(older.result, null);
  assert.deepEqual(older.actions, []);
  const last = await work.change(id, 'revise', change(third.current, { instruction: '增加雨天安排' }));
  assert.equal(store.getRun(last.current.id).input_snapshot.task.work.parentRunId, first.current.id);
  assert.equal((await settled(work, id)).result.summary, '换书会 / 增加雨天安排');
});

test('W3 missing review policy blocks a real start before reserving the request', async (t) => {
  const start = t.mock.fn(() => assert.fail('real start without a review policy'));
  const { work, store } = fixture(t, { canRun: () => true }, () => ({ start })).reopen();
  const input = { mode: 'codex', instruction: '整理行程', requestId: randomUUID() };
  await assert.rejects(work.create(input), { code: 'CAPABILITY_DISABLED' });
  assert.equal(start.mock.callCount(), 0);
  assert.equal(new WorkStore(store).request(input.requestId), undefined);
  const demo = await work.create({ ...input, mode: 'demo' });
  assert.equal((await settled(work, demo.work.id)).current.state, 'ready');
});

test('W2 W3 a safely failed preflight can retry the same request and locked history stays readable', async (t) => {
  let launches = 0;
  const canRun = t.mock.fn(() => true);
  const { reopen } = fixture(t, { canRun, canReview: () => false }, (store) => ({
    inspectWork: () => ({ progress: [], result: null }),
    cancel: (id) => store.getRun(id),
    async start(id, requestId, selection) {
      launches += 1;
      assert.equal(selection.expected_task_revision, store.getTask(id).revision);
      assert.equal(selection.verify, true);
      if (launches === 1) throw new ApiError(400, 'REPOSITORY_UNAVAILABLE', 'fixture preparation failure');
      return store.startRealRun(
        id,
        requestId,
        {
          profile_id: 'fixture',
          model: 'fixture',
          base_revision: 'fixture',
          repository_identity: 'fixture',
          source_path: '/fixture',
          workspace_path: '/fixture/workspace',
          receipt_path: '/fixture/receipt.json',
          runtime_id: 'fixture',
          spawn_nonce: 'fixture',
          timeout_ms: 1,
        },
        selection.expected_task_revision,
        selection,
      );
    },
  }));
  const first = reopen().work;
  const directories = ['C:/fixture/资料'];
  const input = { mode: 'codex', instruction: '整理样例文件', requestId: randomUUID(), directories };
  await assert.rejects(first.create(input), { code: 'REPOSITORY_UNAVAILABLE' });
  assert.deepEqual(first.list().works, []);
  assert.deepEqual(first.organization.list(), []);
  const { work, store } = reopen();
  assert.deepEqual(work.organization.list(), []);
  const started = await work.create(input);
  assert.equal((await work.create(input)).current.id, started.current.id);
  assert.deepEqual(
    work.organization.list().map((item) => item.directories),
    [directories],
  );
  assert.deepEqual(work.organization.candidates(directories[0], new Set([started.work.id])), [
    started.work.id,
  ]);
  assert.equal(launches, 2);
  assert.equal(work.list().busy, true);
  assert.equal(work.list().activeWorkId, started.work.id);
  const stopping = await work.change(started.work.id, 'cancel', change(started.current));
  assert.equal(stopping.current.state, 'running');
  assert.equal(stopping.result, null);
  await assert.rejects(work.create({ mode: 'demo', instruction: '等前一项结束', requestId: randomUUID() }), {
    code: 'RESOURCE_HELD',
  });
  store.finishRealRun(
    started.current.id,
    'interrupted',
    'resource_unknown',
    { resource_state: 'unknown' },
    false,
  );
  const detail = await work.detail(started.work.id);
  assert.equal(detail.current.state, 'interrupted');
  assert.ok(detail.notice);
  assert.ok(!detail.actions.includes('revise'));
  assert.equal(canRun.mock.callCount(), 2, 'only the two launch attempts check local executables');
  await assert.rejects(
    work.change(detail.work.id, 'revise', change(detail.current, { instruction: '继续' })),
    { code: 'RESOURCE_HELD' },
  );
});
test('W6 W7 W8 real review and delivery keep the same package across rejection, retry and visible history', async (t) => {
  let starts = 0;
  let executionOpen = true;
  const canRun = t.mock.fn(() => executionOpen);
  let reviewOpen = true;
  let resultReadable = true;
  let deliverySafe = true;
  let otherPackage = false;
  const cleaned = [];
  const verification = { outcome: 'passed', exit_code: 0, version_match: 'match', reason: 'fixture' };
  const output = (run) => ({ summary: run.input_snapshot.task.work.instruction, outputs: [] });
  const { reopen } = fixture(
    t,
    {
      canRun,
      canReview: () => reviewOpen,
    },
    (store) => ({
      inspectWork(run) {
        const proof = store.getRunEvidence(run.id);
        return {
          progress: proof.output.map((frame) => ({
            label: frame.text, status: 'complete',
            ...(frame.text === '完成检查 1' ? {
              assistants: [{ id: 'one', parent: null, status: '已完成', result: '核对无误' }],
            } : {}),
          })),
          result: resultReadable ? output(run) : null,
          pkg: otherPackage
            ? { id: 'replacement', sha256: 'a'.repeat(64) }
            : store.artifacts(run.id).find((item) => item.type === 'change_package'),
          check: proof.verification?.version_match === 'match' ? 'passed' : 'changed',
        };
      },
      async start(id, requestId, selection) {
        starts += 1;
        if (starts === 2) throw new ApiError(400, 'REPOSITORY_UNAVAILABLE', 'fixture preparation failure');
        const { run } = store.startRealRun(
          id,
          requestId,
          {
            profile_id: 'fixture',
            model: 'fixture',
            base_revision: 'fixture',
            repository_identity: 'fixture',
            source_path: '/fixture',
            workspace_path: '/fixture/workspace',
            receipt_path: '/fixture/receipt.json',
            runtime_id: 'fixture',
            spawn_nonce: 'fixture',
            timeout_ms: 1,
            review_identity: 'fixture',
          },
          selection.expected_task_revision,
          selection,
        );
        const hash = starts.toString(16).repeat(64);
        for (const kind of ['question', 'permission']) {
          const id = randomUUID();
          store.recordInteraction(run.id, 'interaction.opened', {
            kind,
            id,
            blocking: true,
            at: new Date().toISOString(),
          });
          store.recordInteraction(run.id, 'interaction.closed', {
            kind,
            id,
            outcome: kind === 'question' ? 'answered' : 'denied',
            at: new Date().toISOString(),
          });
        }
        store.appendOutput(run.id, 'agent', 'stdout', '完成检查 ' + starts);
        for (const type of ['change_package', 'diff', 'agent_log', 'verification_result']) {
          store.db
            .prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)')
            .run(run.id + '-' + type, run.id, type, type, hash, 1, new Date().toISOString());
        }
        store.enterReview(run.id, { id: run.id + '-change_package', sha256: hash }, verification, {
          resource_state: 'safe',
        });
        return { run: store.getRun(run.id), replay: false };
      },
      async review(id, request) {
        return store.decideReview(id, request);
      },
      async delivery(id, cleanup) {
        if (!deliverySafe) throw new ApiError(409, 'CHECK_FAILED', 'fixture drift');
        if (cleanup) cleaned.push(id);
        return { package: store.artifacts(id).find((item) => item.type === 'change_package') };
      },
    }),
  );
  let { work, store } = reopen();
  const input = { mode: 'codex', instruction: '整理样例文件', requestId: randomUUID() };
  const first = await work.create(input);
  const id = first.work.id;
  assert.equal(first.current.state, 'ready');
  assert.equal(first.progress[0].assistants[0].result, '核对无误');
  assert.equal('repository_path' in store.getTask(id), false);
  assert.equal('verification_draft' in store.getRun(first.current.id).input_snapshot.task, false);
  ({ work, store } = reopen({ canRun: () => true }));
  assert.equal((await work.detail(id)).progress[0].assistants, undefined);
  assert.deepEqual((await work.detail(id)).actions, []);
  await assert.rejects(work.handoff(id, first.current.id), { code: 'WORK_ACTION_UNAVAILABLE' });
  for (const action of ['accept', 'revise']) {
    const request = change(first.current, {
      packageHash: first.packageHash,
      ...(action === 'revise' ? { instruction: '再整理一次' } : {}),
    });
    await assert.rejects(work.change(id, action, request), {
      code: action === 'revise' ? 'CAPABILITY_DISABLED' : 'WORK_ACTION_UNAVAILABLE',
    });
  }
  assert.equal(store.getReviewDecision(first.current.id), null);
  assert.equal(starts, 1);
  ({ work, store } = reopen());
  const projected = await work.handoff(id, first.current.id);
  assert.deepEqual(
    projected.trace.map((event) => event.kind),
    [
      'attempt.started',
      'question.opened',
      'question.closed',
      'permission.opened',
      'permission.closed',
      'result.sealed',
      'execution.ended',
    ],
  );
  for (const i of [1, 3]) assert.equal(projected.trace[i + 1].replyTo, projected.trace[i].id);
  assert.equal(projected.trace.at(-1).resources, 'released');
  assert.ok(!JSON.stringify(projected).includes('完成检查'));
  assert.deepEqual(first.progress, [{
    label: '完成检查 1', status: 'complete',
    assistants: [{ id: 'one', parent: null, status: '已完成', result: '核对无误' }],
  }]);
  assert.ok(!first.actions.includes('archive'));
  await assert.rejects(work.change(id, 'archive', change(first.current)), {
    code: 'WORK_ACTION_UNAVAILABLE',
  });
  assert.equal(work.list().busy, false);
  assert.match(first.notice, /稍后验收/);
  const next = await work.create({ mode: 'demo', instruction: '另一个计划', requestId: randomUUID() });
  const awaiting = await work.detail(id);
  assert.equal(awaiting.current.state, 'ready');
  assert.match(awaiting.notice, /其他工作/);
  assert.deepEqual(awaiting.actions, []);
  assert.equal(awaiting.result.summary, input.instruction);
  await assert.rejects(work.change(id, 'accept', change(first.current, { packageHash: first.packageHash })), {
    code: 'WORK_ACTION_UNAVAILABLE',
  });
  assert.equal(store.getReviewDecision(first.current.id), null);
  await settled(work, next.work.id);
  assert.ok((await work.detail(id)).actions.includes('accept'));
  await assert.rejects(work.create({ ...input, mode: 'demo' }), { code: 'IDEMPOTENCY_CONFLICT' });
  await assert.rejects(work.change(id, 'accept', change(first.current, { packageHash: 'f'.repeat(64) })), {
    code: 'PACKAGE_MISMATCH',
  });
  assert.equal(store.getReviewDecision(first.current.id), null);

  const revise = change(first.current, { packageHash: first.packageHash, instruction: '按文件名排序' });
  await assert.rejects(work.change(id, 'revise', revise), { code: 'REPOSITORY_UNAVAILABLE' });
  assert.equal((await work.detail(id)).current.state, 'retained');
  assert.equal(store.getReviewDecision(first.current.id).decision, 'revise');
  assert.equal(store.getTask(id).state, 'ready');
  assert.equal(store.getReviewDecision(first.current.id).change_package_sha256, first.packageHash);
  ({ work, store } = reopen());
  const second = await work.change(id, 'revise', revise);
  assert.equal(second.current.state, 'ready');
  assert.equal(second.history.length, 2);
  const retained = await work.detail(id, first.current.id);
  assert.equal(retained.current.state, 'retained');
  assert.equal(retained.result.summary, input.instruction);
  assert.deepEqual(retained.actions, []);
  await assert.rejects(
    work.change(id, 'download', change(first.current, { packageHash: first.packageHash })),
    {
      code: 'WORK_ACTION_UNAVAILABLE',
    },
  );
  assert.equal(store.getRun(second.current.id).input_snapshot.task.work.parentRunId, first.current.id);
  assert.equal(store.getTask(id).goal, '整理样例文件');
  assert.equal((await work.change(id, 'revise', revise)).current.id, second.current.id);
  assert.equal(starts, 3);

  const accept = change(second.current, { packageHash: second.packageHash });
  executionOpen = false;
  assert.deepEqual((await work.detail(id)).actions, []);
  await assert.rejects(work.change(id, 'accept', accept), { code: 'WORK_ACTION_UNAVAILABLE' });
  executionOpen = true;
  resultReadable = false;
  assert.ok(!(await work.detail(id)).actions.includes('accept'));
  assert.ok(!(await work.detail(id)).actions.includes('revise'));
  await assert.rejects(work.change(id, 'accept', accept), { code: 'WORK_ACTION_UNAVAILABLE' });
  resultReadable = true;
  await work.change(id, 'accept', accept);
  const download = change(second.current, { packageHash: second.packageHash });
  otherPackage = true;
  const damaged = await work.detail(id);
  assert.equal(damaged.current.state, 'accepted');
  assert.equal(damaged.result, null);
  assert.deepEqual(damaged.actions, ['archive']);
  assert.equal(store.getReviewDecision(second.current.id).change_package_sha256, second.packageHash);
  otherPackage = false;
  deliverySafe = false;
  await assert.rejects(work.change(id, 'download', download), { code: 'CHECK_FAILED' });
  assert.equal((await work.detail(id)).current.state, 'accepted');
  deliverySafe = true;
  assert.equal((await work.change(id, 'download', download)).summary, '按文件名排序');

  const third = await work.change(
    id,
    'revise',
    change(second.current, { packageHash: second.packageHash, instruction: '加入标题' }),
  );
  const history = await work.detail(id, second.current.id);
  assert.equal(history.current.state, 'accepted');
  const beforeReads = canRun.mock.callCount();
  assert.equal((await work.detail(id)).current.id, third.current.id);
  assert.deepEqual((await work.detail(id, second.current.id)).current, history.current);
  await work.handoff(id, second.current.id);
  assert.equal(canRun.mock.callCount() - beforeReads, 2);
  assert.deepEqual(history.progress, [{ label: '完成检查 3', status: 'complete' }]);
  assert.equal(store.getRun(third.current.id).input_snapshot.task.work.parentRunId, second.current.id);
  assert.equal((await work.change(id, 'download', download)).summary, '按文件名排序');
  await work.change(id, 'reject', change(third.current, { packageHash: third.packageHash }));
  assert.equal(store.getReviewDecision(third.current.id).decision, 'reject');
  assert.equal((await work.detail(id)).current.state, 'rejected');
  const cleanup = change(second.current, { packageHash: second.packageHash });
  deliverySafe = false;
  await assert.rejects(work.change(id, 'cleanup', cleanup), { code: 'CHECK_FAILED' });
  assert.deepEqual(cleaned, []);
  deliverySafe = true;
  await work.change(id, 'cleanup', cleanup);
  ({ work, store } = reopen());
  const cleanedVersion = await work.change(id, 'cleanup', cleanup);
  assert.deepEqual(cleaned, [second.current.id]);
  assert.deepEqual(cleanedVersion.actions, ['download']);
  assert.equal(cleanedVersion.current.state, 'accepted');
  assert.equal((await work.change(id, 'download', download)).summary, '按文件名排序');
  verification.version_match = 'changed';
  const drifted = await work.change(
    id,
    'revise',
    change(third.current, { packageHash: third.packageHash, instruction: '调整顺序' }),
  );
  assert.deepEqual(drifted.actions, ['revise', 'reject']);
  assert.match(drifted.notice, /文件发生变化/);
  assert.deepEqual(
    work.list().works.filter((row) => row.id === id),
    [drifted.work],
  );
  assert.deepEqual(
    work.list().works.filter((row) => row.id !== id),
    [(await work.detail(next.work.id)).work],
  );
  await assert.rejects(
    work.change(id, 'accept', change(drifted.current, { packageHash: drifted.packageHash })),
    { code: 'WORK_ACTION_UNAVAILABLE' },
  );
  reviewOpen = false;
  assert.equal((await work.detail(id, second.current.id)).result.summary, '按文件名排序');
  await assert.rejects(work.change(id, 'download', download), { code: 'WORK_ACTION_UNAVAILABLE' });
  for (const policy of [
    { canRun: () => true },
    { canRun: () => true, canReview: (run) => run.input_snapshot.execution.review_identity === 'other' },
    { canRun: () => false, canReview: () => false },
  ]) {
    ({ work, store } = reopen(policy));
    const saved = await work.detail(id, second.current.id);
    assert.equal(saved.current.state, 'accepted');
    assert.deepEqual(saved.actions, []);
    await assert.rejects(work.handoff(id, second.current.id), { code: 'WORK_ACTION_UNAVAILABLE' });
    await assert.rejects(work.change(id, 'download', download), { code: 'WORK_ACTION_UNAVAILABLE' });
    assert.equal(store.getReviewDecision(second.current.id).change_package_sha256, second.packageHash);
  }
  reviewOpen = true;
  assert.equal((await reopen().work.change(id, 'download', download)).summary, '按文件名排序');
});

test('W1 W2 work materials reach only the selected attempt, without leaking into history', async (t) => {
  const original = {
    name: '要点.txt',
    mimeType: 'text/plain',
    base64: Buffer.from('约定周六见').toString('base64'),
  };
  const input = { mode: 'codex', instruction: '阅读材料', materials: [original], requestId: randomUUID() };
  const received = [];
  const { work, store } = fixture(t, { canRun: () => true, canReview: () => true }, (db) => ({
    async start(taskId, operationId) {
      received.push(new WorkStore(db).materials(taskId, operationId));
      throw new ApiError(400, 'REPOSITORY_UNAVAILABLE', 'fixture');
    },
  })).reopen();
  for (const name of ['../escape', 'a/b.txt', 'name:payload', 'NUL.txt', 'x\\y', '.']) {
    await assert.rejects(work.create({ ...input, materials: [{ ...original, name }] }), {
      code: 'INVALID_INPUT',
    });
  }
  for (const materials of [
    [original, original],
    [{ ...original, base64: 'abc!' }],
    [{ ...original, base64: Buffer.alloc(8388609).toString('base64') }],
  ]) {
    await assert.rejects(work.create({ ...input, materials }), { code: 'INVALID_INPUT' });
  }
  await assert.rejects(work.create({ ...input, mode: 'demo' }), { code: 'INVALID_INPUT' });
  await assert.rejects(work.create(input), { code: 'REPOSITORY_UNAVAILABLE' });
  const record = new WorkStore(store).request(input.requestId);
  assert.equal(JSON.stringify(store.getTask(record.task_id)).includes(original.base64), false);
  assert.deepEqual(received, [[original]]);
  await assert.rejects(work.create({ ...input, materials: [{ ...original, base64: 'YQ==' }] }), {
    code: 'IDEMPOTENCY_CONFLICT',
  });
  assert.equal(received.length, 1);
});

test('missing review policy denies real reads and protected actions without disabling demo or stop', () => {
  const real = { execution_mode: 'real', state: 'completed' };
  const demo = { ...real, execution_mode: 'mock' };
  const options = { canRun: () => assert.fail('check review access before execution access') };
  const execution = new WorkExecution(null, null, null, null, options);
  assert.equal(execution.canRead(real), false);
  assert.equal(execution.canAct(real, true), false);
  assert.equal(execution.canAct({ ...real, state: 'running' }, false), true);
  assert.equal(execution.canRead(demo), true);
  assert.equal(execution.canAct(demo, true), true);
});

test('only an explicit boolean grant enables a real start or a protected action', () => {
  const run = { execution_mode: 'real', state: 'completed' };
  for (const canRun of [undefined, true, () => 'false', async () => false]) {
    const policy = { canRun, canReview: () => true };
    const execution = new WorkExecution(null, null, null, null, policy);
    assert.equal(execution.canRead(run), true);
    assert.equal(execution.canAct(run, true), false);
    assert.throws(() => execution.assertStart('codex'), { code: 'CAPABILITY_DISABLED' });
  }
  const execution = new WorkExecution(null, null, null, null, { canRun: () => true, canReview: true });
  assert.equal(execution.canRead(run), false);
  assert.equal(execution.canAct(run, true), false);
});

test('a prior review grant cannot authorize a later read or a different attempt', () => {
  const run = { id: 'first', execution_mode: 'real', state: 'completed' };
  let granted = run.id;
  const canRun = () => true;
  const execution = new WorkExecution(null, null, null, null, {
    canRun,
    canReview: (attempt) => attempt.id === granted,
  });
  for (let turn = 0; turn < 150; turn++) {
    granted = turn % 3 === 0 ? run.id : 'other';
    assert.equal(execution.canRead(run), granted === run.id);
    assert.equal(execution.canAct(run, true), granted === run.id);
    assert.equal(execution.canRead({ ...run, id: 'never' }), false);
  }
});

test('W6 only the exact decided package is eligible for reading and delivery', () => {
  const pkg = { id: 'invitation', sha256: 'a'.repeat(64) };
  const run = { state: 'completed', decidedPackageId: pkg.id, decidedHash: pkg.sha256 };
  const output = { pkg, check: 'passed', result: { summary: '邀请', outputs: [] }, progress: [] };
  assert.equal(deliveryState(output, run), 'matched');
  assert.equal(deliveryState({ ...output, check: 'failed' }, run), 'matched');
  assert.equal(deliveryState({ ...output, check: 'changed' }, run), 'unmatched');
  assert.equal(deliveryState({ ...output, pkg: undefined }, run), 'missing');
  for (const mismatch of [
    { decidedPackageId: 'other' },
    { decidedHash: 'b'.repeat(64) },
    { decidedHash: null },
  ]) {
    assert.equal(deliveryState(output, { ...run, ...mismatch }), 'missing');
  }
});

test('无法强制限制原生子助手时不启动', async t => {
  const { work } = fixture(t, { canRun: () => true }).reopen();
  await assert.rejects(work.create({
    mode: 'codex', requestId: randomUUID(), instruction: '核对通知', requireNoSubagents: true,
  }), /无法保证禁止原生子助手/);
  assert.deepEqual(work.list().works, []);
});
