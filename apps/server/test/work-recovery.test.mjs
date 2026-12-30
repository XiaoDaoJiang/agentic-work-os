import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ApiError } from '../dist/contracts.js';
import { Store } from '../dist/store.js';
import { textProof } from '../dist/work-output.js';
import { WorkService } from '../dist/work-service.js';
import { WorkStore } from '../dist/work-store.js';

const collision = { code: 'IDEMPOTENCY_CONFLICT' };
const held = { code: 'RESOURCE_HELD' };
const lost = new Error('simulated loss after a durable write');
const create = () => ({ mode: 'codex', instruction: '周末行程', requestId: randomUUID() });
const target = ({ current, packageHash }, options) => ({
  runId: current.id,
  packageHash,
  requestId: randomUUID(),
  ...options,
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'work-recovery-'));
  const f = { reopen, starts: 0, reads: 0, reviews: 0, deliveries: 0, unavailable: new Set() };
  function stop(point) {
    if (f.cut === point) throw lost;
  }
  function reopen() {
    f.store?.close();
    const store = new Store(join(root, 'state.sqlite'));
    f.store = store;
    store.recoverInterrupted();
    f.records = new WorkStore(store);
    const pkg = (id) => store.artifacts(id).find((item) => item.type === 'change_package');
    const driver = {
      start(id, key, selection) {
        stop('input');
        store.reservePreparation(id, key);
        stop('reserved');
        const { run } = store.startRealRun(
          id,
          key,
          { review_identity: 'fixture', runtime_id: f.channel },
          selection.expected_task_revision,
          selection,
        );
        stop('registered');
        f.starts++;
        if (f.cut === 'failed') {
          store.finishRealRun(run.id, 'failed', 'agent_exited', { resource_state: 'safe' }, true);
        } else {
          const insert = store.db.prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)');
          const hash = f.starts.toString(16).padStart(64, '0');
          for (const type of ['change_package', 'diff', 'agent_log', 'verification_result'])
            insert.run(run.id + type, run.id, type, type, hash, 1, new Date().toISOString());
          store.enterReview(
            run.id,
            pkg(run.id),
            { outcome: 'passed', exit_code: 0, version_match: 'match', reason: 'fixture' },
            { resource_state: 'safe' },
          );
        }
        stop('sealed');
        return { run: store.getRun(run.id) };
      },
      inspectWork(run) {
        f.reads++;
        return {
          progress: [],
          pkg: pkg(run.id),
          check: 'passed',
          result: f.unavailable.has(run.id)
            ? null
            : { summary: run.input_snapshot.task.work.instruction, outputs: [] },
        };
      },
      review(id, decision) {
        f.reviews++;
        const response = store.decideReview(id, decision);
        stop('decided');
        return response;
      },
      delivery(id) {
        f.deliveries++;
        if (f.drift) throw new ApiError(409, 'CHECK_FAILED', 'fixture drift');
        stop('delivery');
        return { package: pkg(id) };
      },
    };
    f.work = new WorkService(store, {}, driver, {
      canRun: () => true,
      canReview: (run) => run.id !== f.revoked,
      examples: [],
    });
    f.cut = undefined;
  }
  t.after(() => {
    f.store.close();
    rmSync(root, { recursive: true, force: true });
  });
  reopen();
  return f;
}

for (const cut of ['input', 'reserved', 'registered', 'sealed', 'reply']) {
  test('W1 W2 W3 create survives two reopens after ' + cut, async (t) => {
    const f = fixture(t);
    const input = { ...create(), directories: ['C:/fixture/行程'] };
    f.cut = cut;
    if (cut === 'reply') await f.work.create(input);
    else await assert.rejects(f.work.create(input), lost);
    const id = f.records.request(input.requestId).task_id;
    const run = f.store.listRuns(id)[0];
    for (let pass = 0; pass < 2; pass++) {
      f.reopen();
      await assert.rejects(f.work.create({ ...input, instruction: '替换行程' }), collision);
      if (!f.store.listRuns(id).length) {
        assert.throws(() => f.work.trace(id), { code: 'NOT_FOUND' });
        assert.deepEqual(f.work.list().works, []);
        assert.deepEqual(f.work.organization.list(), []);
        assert.deepEqual(f.work.matchingGoals('行程'), {});
      }
      if (cut === 'reserved') {
        await assert.rejects(f.work.create(input), held);
        assert.equal(f.store.resourceLock().task_id, id);
        continue;
      }
      const view = await f.work.create(input);
      assert.equal(view.work.id, id);
      if (run) assert.equal(view.current.id, run.id);
      assert.equal(view.current.state, cut === 'registered' ? 'interrupted' : 'ready');
      if (cut === 'registered') {
        assert.deepEqual(f.work.trace(id).activities, []);
        assert.equal(f.store.resourceLock().run_id, run.id);
        await assert.rejects(f.work.create(create()), held);
      }
      assert.deepEqual(f.work.organization.list()[0].directories, input.directories);
    }
    assert.equal(f.store.listTasks().length, 1);
    assert.equal(f.store.listRuns().length, cut === 'reserved' ? 0 : 1);
    assert.equal(f.starts, ['registered', 'reserved'].includes(cut) ? 0 : 1);
  });
}

test('checking a text submission reads the original attempt without starting or completing it', async (t) => {
  const f = fixture(t);
  const original = create();
  const quote = await f.work.create(original);
  await f.work.change(quote.work.id, 'accept', target(quote));
  const source = f.work.textSource(quote.work.id, quote.current.id);
  const { version: _version, ...textSource } = source;
  const input = { ...create(), textSource };
  const check = () => f.work.textSubmission(input.requestId);
  const changes = () => f.store.db.prepare('SELECT total_changes() AS n').get().n;
  assert.deepEqual(check(), { status: 'absent' });
  assert.throws(() => f.work.textSubmission(original.requestId), { code: 'NOT_FOUND' });
  f.cut = 'input';
  await assert.rejects(f.work.create(input), lost);
  f.reopen();
  const before = changes();
  assert.deepEqual(check(), { status: 'pending', source });
  f.revoked = quote.current.id;
  assert.deepEqual(check(), { status: 'pending' });
  assert.equal(changes(), before);
  assert.equal(f.starts, 1);
  f.revoked = undefined;
  f.cut = 'sealed';
  await assert.rejects(f.work.create(input), lost);
  f.reopen();
  const workId = f.records.request(input.requestId).task_id;
  const attemptId = f.store.listRuns(workId)[0].id;
  const started = { status: 'started', workId, attemptId };
  const after = changes();
  assert.deepEqual(check(), { ...started, source });
  f.revoked = quote.current.id;
  assert.deepEqual(check(), started);
  f.revoked = attemptId;
  assert.throws(check, { code: 'NOT_FOUND' });
  assert.equal(changes(), after);
  assert.equal(f.starts, 2);
  assert.equal(f.records.request(input.requestId).completed_at, null);
});

test('K3.1-2 text material checks delivery once and replay needs no new access or launch', async (t) => {
  const f = fixture(t);
  const origin = await f.work.create({ ...create(), instruction: '旧报价' });
  const { id } = origin.work;
  const attempt = origin.current.id;
  await f.work.change(id, 'accept', target(origin));
  const { version, ...textSource } = f.work.textSource(id, attempt);
  const input = { ...create(), textSource };
  f.drift = true;
  await assert.rejects(f.work.create(input), { code: 'CHECK_FAILED' });
  f.drift = false;
  f.revoked = attempt;
  const reads = f.reads;
  await assert.rejects(f.work.create(input), { code: 'TEXT_SOURCE_UNAVAILABLE' });
  assert.equal(f.reads, reads);
  assert.equal(f.starts, 1);
  f.revoked = undefined;
  f.cut = 'sealed';
  await assert.rejects(f.work.create(input), lost);
  f.reopen();
  const budget = f.records.request(input.requestId).task_id;
  const snapshot = () => [
    f.starts,
    f.reads,
    f.deliveries,
    f.store.db.prepare('SELECT total_changes() AS n').get().n,
  ];
  const before = snapshot();
  assert.deepEqual(f.work.trace(budget).textMaterial, {
    delivery: 'unknown',
    source: { ...textSource, version },
  });
  assert.equal(f.work.list().works.length, 2);
  assert.deepEqual(snapshot(), before);
  f.unavailable.add(attempt);
  assert.deepEqual((await f.work.detail(budget)).textMaterial, { delivery: 'unknown' });
  f.revoked = attempt;
  const recovered = await f.work.create(input);
  assert.equal(recovered.work.id, budget);
  assert.deepEqual(recovered.textMaterial, { delivery: 'unknown' });
  assert.doesNotMatch(
    JSON.stringify(f.work.trace(budget)),
    new RegExp([id, attempt, textSource.sha256, '旧报价'].join('|')),
  );
  assert.equal(f.starts, 2);
  assert.equal(f.deliveries, 2);
});

for (const at of [undefined, 'channel 1']) {
  test('text material matches the receipt despite ' + (at ? 'invalid' : 'missing') + ' time', async (t) => {
    const f = fixture(t);
    const origin = await f.work.create(create());
    await f.work.change(origin.work.id, 'accept', target(origin));
    const { version: _version, ...textSource } = f.work.textSource(origin.work.id, origin.current.id);
    const input = { ...create(), textSource };
    f.channel = randomUUID();
    f.cut = 'registered';
    await assert.rejects(f.work.create(input), lost);
    const id = f.records.request(input.requestId).task_id;
    const [run] = f.store.listRuns(id);
    const proof = textProof(f.channel, textSource.sha256);
    const row = { attemptId: run.id, proof, at };
    const insert = f.store.db.prepare(
      "INSERT INTO events(run_id,sequence,type,payload_json) VALUES (?,?,'material.received',?)",
    );
    insert.run(run.id, 1, JSON.stringify({ ...row, attemptId: 'another-run' }));
    insert.run(run.id, 2, JSON.stringify({ ...row, proof: 'wrong-proof' }));
    const unconfirmed = f.work.trace(id);
    assert.equal(unconfirmed.textMaterial.delivery, 'unknown');
    assert.equal(unconfirmed.textReceipt, undefined);
    insert.run(run.id, 3, JSON.stringify(row));
    insert.run(run.id, 4, JSON.stringify({ ...row, at: '2026-01-01T00:00:00.000Z' }));
    f.reopen();
    const trace = f.work.trace(id);
    assert.equal(trace.textMaterial.delivery, 'provided');
    assert.deepEqual(trace.textReceipt, { id: run.id + '_material_3', kind: 'material.received', at: null });
  });
}

test('K3.1-1 reading the original submission, draft and decision rechecks access without opening results', async (t) => {
  const f = fixture(t);
  const input = create();
  const first = await f.work.create(input);
  const id = first.work.id;
  const source = first.current.id;
  await f.work.change(id, 'accept', target(first));
  const request = target(first, { instruction: '第二版', sourceRunId: source });
  const second = await f.work.change(id, 'revise', request);
  const other = await f.work.create(create());
  f.reopen();
  const effects = () => [
    f.store.db.prepare('SELECT total_changes() AS n').get().n,
    f.starts,
    f.reads,
    f.deliveries,
  ];
  const baseline = effects();
  const original = f.work.trace(id, source);
  const [received, sealed, ended, decided] = original.events;
  assert.equal(sealed.kind, 'result.sealed');
  assert.equal(decided.outcome, 'accepted');
  assert.deepEqual(original.links, [
    { kind: 'requestedBy', eventId: received.id, requestId: input.requestId },
    { kind: 'decisionOn', eventId: decided.id, workId: id, attemptId: source },
  ]);
  assert.deepEqual(original.activities[0], {
    kind: 'execution',
    startEventId: null,
    endEventId: ended.id,
    durationMs: null,
  });
  const trace = f.work.trace(id);
  assert.equal(trace.attemptId, second.current.id);
  assert.equal(trace.links[0].requestId, request.requestId);
  assert.equal(trace.links[1].attemptId, source);
  assert.equal(trace.activities.at(-1).kind, 'review');
  assert.equal(trace.activities.at(-1).durationMs, null);
  assert.throws(() => f.work.trace(id, other.current.id), { code: 'NOT_FOUND' });
  f.revoked = source;
  assert.throws(() => f.work.trace(id, source), { code: 'NOT_FOUND' });
  const redacted = f.work.trace(id);
  assert.equal(redacted.unavailable, 1);
  assert.deepEqual(redacted.links, [trace.links[0]]);
  for (const hidden of [source, input.requestId, input.instruction, request.instruction])
    assert.ok(!JSON.stringify(redacted).includes(hidden));
  f.revoked = undefined;
  assert.deepEqual(f.work.trace(id), trace);
  assert.deepEqual(effects(), baseline);
});

test('K3.1-1 simultaneous questions keep their own times and a late reply cannot close a new question', async (t) => {
  const f = fixture(t);
  const input = create();
  f.cut = 'registered';
  await assert.rejects(f.work.create(input), lost);
  const id = f.records.request(input.requestId).task_id;
  const [run] = f.store.listRuns(id);
  function record(key, seconds, outcome) {
    f.store.recordInteraction(run.id, outcome ? 'interaction.closed' : 'interaction.opened', {
      kind: 'question',
      id: key,
      blocking: true,
      outcome,
      at: '2026-12-28T10:00:0' + seconds + 'Z',
    });
  }
  record('q1', 1);
  record('q2', 2);
  record('q1', 3, 'expired');
  record('q1', 4, 'answered');
  record('q2', 5, 'answered');
  record('q3', 6);
  record('q4', 7);
  record('q4', 9, 'answered');
  const trace = f.work.trace(id);
  assert.deepEqual(
    trace.events.map((e) => e.seq),
    [1, 2, 4, 6, 10, 12, 14, 16],
  );
  assert.deepEqual(trace.links.slice(1), [
    { kind: 'replyTo', eventId: run.id + '_6', targetEventId: run.id + '_2' },
    { kind: 'replyTo', eventId: run.id + '_10', targetEventId: run.id + '_4' },
    { kind: 'replyTo', eventId: run.id + '_16', targetEventId: run.id + '_14' },
  ]);
  assert.deepEqual(trace.activities, [
    { kind: 'question', startEventId: run.id + '_2', endEventId: run.id + '_6', durationMs: 2000 },
    { kind: 'question', startEventId: run.id + '_4', endEventId: run.id + '_10', durationMs: 3000 },
    { kind: 'question', startEventId: run.id + '_12', endEventId: null, durationMs: null },
    { kind: 'question', startEventId: run.id + '_14', endEventId: run.id + '_16', durationMs: 2000 },
  ]);
  const seen = [];
  const replay = [];
  for (const records of [seen, replay]) {
    const returned = f.work.trace(id, run.id, (record) => records.push(record));
    assert.deepEqual(returned, trace);
    returned.activities[0].startEventId = 'edited';
  }
  assert.deepEqual(
    f.work.trace(id, run.id, () => {
      throw lost;
    }),
    trace,
  );
  assert.deepEqual(
    f.work.trace(id, run.id, () => new Promise(() => {})),
    trace,
  );
  assert.deepEqual(f.work.trace(id), trace);
  await Promise.resolve();
  assert.deepEqual(
    seen,
    trace.activities.map((activity) => ({ attemptId: run.id, ...activity })),
  );
  assert.deepEqual(replay, seen);
});

async function revision(t, cut) {
  const f = fixture(t);
  const first = await f.work.create(create());
  const id = first.work.id;
  await f.work.change(id, 'accept', target(first));
  const [practice] = f.work.practices.update(id, {
    action: 'save',
    runId: first.current.id,
    text: '列出费用',
  }).choices;
  const second = await f.work.change(id, 'revise', target(first, { instruction: '加一天' }));
  const request = target(second, {
    instruction: '补充雨天安排',
    requirements: '限三百元',
    once: true,
    sourceRunId: first.current.id,
    practiceId: practice.id,
    materials: [{ name: '预算.txt', mimeType: 'text/plain', base64: 'MzAw' }],
  });
  const send = (input = request) => f.work.change(id, 'revise', input);
  f.cut = cut;
  let saved;
  if (cut === 'control' || cut === 'reply') saved = await send();
  else await assert.rejects(send(), lost);
  const previous = f.store.getReviewDecision(second.current.id);
  assert.equal(previous.decision, 'revise');
  assert.equal(previous.change_package_sha256, second.packageHash);
  const original = f.store.listRuns().length;
  for (let pass = 0; pass < 2 && cut !== 'control'; pass++) {
    f.reopen();
    assert.equal(f.store.listRuns().length, pass ? 3 : original);
    await assert.rejects(send({ ...request, materials: [] }), collision);
    await assert.rejects(send({ ...request, sourceRunId: second.current.id }), collision);
    const current = await send();
    if (saved) assert.equal(current.current.id, saved.current.id);
    saved = current;
    assert.deepEqual(f.store.getReviewDecision(second.current.id), previous);
  }
  assert.equal(f.reviews, 2);
  assert.equal(f.starts, cut === 'registered' ? 2 : 3);
  if (cut === 'registered') assert.equal(f.store.resourceLock().run_id, saved.current.id);
  const run = f.store.getRun(saved.current.id);
  const operation = f.records.request(request.requestId).operation_id;
  assert.equal(f.records.runs(id).length, 3);
  assert.equal(run.input_snapshot.task.work.parentRunId, first.current.id);
  assert.deepEqual(run.input_snapshot.task.work.practice, practice);
  assert.deepEqual(f.records.materials(id, operation), request.materials);
  const { snapshot } = await f.work.handoff(id, run.id);
  assert.deepEqual(snapshot.decisions, [
    { attemptId: first.current.id, state: 'accepted' },
    { attemptId: second.current.id, state: 'retained' },
  ]);
  assert.equal(snapshot.parentVersion, 1);
  assert.equal(snapshot.attemptNumber, 3);
  return {
    goal: snapshot.goal,
    instruction: snapshot.instruction,
    requirements: snapshot.requirements,
    once: snapshot.once,
    states: saved.history.map((r) => r.state),
    hash: saved.packageHash,
    actions: saved.actions,
    result: saved.result,
  };
}

test('W2 W5 W6 W7 retries keep the chosen version, practice, materials and prior decisions', async (t) => {
  const control = await revision(t, 'control');
  assert.deepEqual(control.states, ['accepted', 'retained', 'ready']);
  assert.equal(control.goal, '周末行程');
  assert.equal(control.instruction, '补充雨天安排');
  assert.equal(control.requirements, '限三百元');
  assert.equal(control.once, true);
  for (const cut of ['decided', 'input', 'sealed', 'reply'])
    assert.deepEqual(await revision(t, cut), control, cut);
  const interrupted = await revision(t, 'registered');
  assert.deepEqual(interrupted.states, ['accepted', 'retained', 'interrupted']);
  assert.deepEqual(interrupted.actions, ['archive']);
  assert.equal(interrupted.result, null);
});

test('W2 W5 a 2.0 reader can replay revisions from the latest or an explicit source', async (t) => {
  const f = fixture(t);
  const first = await f.work.create(create());
  const id = first.work.id;
  let latest = first;
  for (const sourceRunId of [undefined, first.current.id]) {
    const request = {
      runId: latest.current.id,
      requestId: randomUUID(),
      packageHash: latest.packageHash,
      instruction: '加一天',
      sourceRunId,
    };
    latest = await f.work.change(id, 'revise', request);
    const stored = f.store.db
      .prepare('SELECT input_json FROM work_requests WHERE request_id=?')
      .get(request.requestId);
    assert.equal(stored.input_json, JSON.stringify(request), '2.0 compares the original JSON verbatim');
    assert.equal(latest.current.parentRunId, first.current.id);
  }
});

test('W5 a retry cannot silently choose an older draft when the original source is unreadable', async (t) => {
  const f = fixture(t);
  const first = await f.work.create(create());
  const id = first.work.id;
  const second = await f.work.change(id, 'revise', target(first, { instruction: '加一天' }));
  f.cut = 'failed';
  const failed = await f.work.change(id, 'revise', target(second, { instruction: '改用表格' }));
  const request = target(failed, { instruction: '加一列' });
  const retry = () => f.work.change(id, 'revise', request);
  f.cut = 'input';
  await assert.rejects(retry(), lost);
  assert.equal(f.store.getTask(id).work.parentRunId, second.current.id);
  f.unavailable.add(second.current.id);
  for (let pass = 0; pass < 2; pass++) {
    f.reopen();
    await assert.rejects(retry(), { code: 'INVALID_INPUT' });
    assert.equal(f.store.listRuns().length, 3);
    assert.equal(f.starts, 3);
  }
  f.unavailable.clear();
  assert.equal((await retry()).current.parentRunId, second.current.id);
});

test('W5 an explicit retry keeps an empty starting point even if a prior result becomes readable', async (t) => {
  const f = fixture(t);
  const first = await f.work.create(create());
  const id = first.work.id;
  f.cut = 'failed';
  const failed = await f.work.change(id, 'revise', target(first, { instruction: '按地点排序' }));
  f.revoked = first.current.id;
  f.cut = 'input';
  const request = target(failed, { instruction: '按日期排序' });
  await assert.rejects(f.work.change(id, 'revise', request), lost);
  f.revoked = undefined;
  for (let pass = 0; pass < 2; pass++) {
    f.reopen();
    await assert.rejects(
      f.work.change(id, 'revise', { ...request, sourceRunId: first.current.id }),
      collision,
    );
    const retried = await f.work.change(id, 'revise', request);
    assert.equal(retried.current.parentRunId, undefined);
    assert.equal(f.starts, 3);
  }
});

test('W5 legacy requests reuse a known source but never guess a fallback for a failed attempt', async (t) => {
  const f = fixture(t);
  const first = await f.work.create(create());
  const id = first.work.id;
  const legacy = (view) => {
    const input = {
      runId: view.current.id,
      requestId: randomUUID(),
      packageHash: view.packageHash,
      instruction: '加一天',
    };
    f.records.addRequest(input.requestId, id, 'revise', input.runId, JSON.stringify(input));
    return () => f.work.change(id, 'revise', input);
  };
  const revise = legacy(first);
  f.reopen();
  f.cut = 'failed';
  const failed = await revise();
  assert.equal(failed.current.parentRunId, first.current.id);
  const unknown = legacy(failed);
  f.reopen();
  await assert.rejects(unknown(), { code: 'INVALID_INPUT' });
  assert.equal((await revise()).current.id, failed.current.id);
  assert.equal(f.starts, 2);
});

test('W7 twelve references share a version check only until the next read', async (t) => {
  const f = fixture(t);
  const source = await f.work.create(create());
  const add = { workId: source.work.id, attemptId: source.current.id };
  await f.work.change(add.workId, 'accept', target(source));
  for (let i = 0; i < 12; i++) {
    const from = await f.work.create(create());
    await f.work.organization.update(from.work.id, { revision: 0, add });
  }
  f.reopen();
  const detail = t.mock.method(f.work, 'detail');
  assert.equal((await f.work.organization.inspect(add.workId)).backlinks.length, 12);
  assert.equal(detail.mock.callCount(), 1);
  f.revoked = add.attemptId;
  assert.deepEqual((await f.work.organization.inspect(add.workId)).backlinks, []);
  assert.equal(detail.mock.callCount(), 2);
});

for (const action of ['accept', 'reject']) {
  test(
    'W6 W7 a lost ' + action + ' receipt stays bound to the decided package after another revision',
    async (t) => {
      const f = fixture(t);
      const first = await f.work.create(create());
      const id = first.work.id;
      const request = target(first);
      f.cut = 'decided';
      await assert.rejects(f.work.change(id, action, request), lost);
      const decision = f.store.getReviewDecision(first.current.id);
      assert.equal(decision.change_package_sha256, first.packageHash);
      f.reopen();
      const next = await f.work.change(id, 'revise', target(first, { instruction: '增加提醒' }));
      for (let pass = 0; pass < 2; pass++) {
        f.reopen();
        await assert.rejects(
          f.work.change(id, action, { ...request, packageHash: 'f'.repeat(64) }),
          collision,
        );
        const result = await f.work.change(id, action, request);
        assert.equal(result.current.id, first.current.id);
        assert.equal(result.current.state, action === 'accept' ? 'accepted' : 'rejected');
        assert.equal(result.work.latestRunId, next.current.id);
        assert.deepEqual(f.store.getReviewDecision(first.current.id), decision);
        assert.equal(f.reviews, 1);
        assert.equal(f.starts, 2);
      }
    },
  );
}

test('W6 W7 W8 a repeated download still checks authorization, drift and readability', async (t) => {
  const f = fixture(t);
  const first = await f.work.create(create());
  const id = first.work.id;
  await f.work.change(id, 'accept', target(first));
  const request = target(first);
  const download = () => f.work.change(id, 'download', request);
  f.cut = 'delivery';
  await assert.rejects(download(), lost);
  f.reopen();
  assert.deepEqual(await download(), first.result);
  f.reopen();
  f.revoked = first.current.id;
  await assert.rejects(download(), { code: 'WORK_ACTION_UNAVAILABLE' });
  assert.equal(f.deliveries, 2);
  f.revoked = undefined;
  f.drift = true;
  await assert.rejects(download(), { code: 'CHECK_FAILED' });
  f.drift = false;
  f.unavailable.add(first.current.id);
  await assert.rejects(download(), { code: 'WORK_ACTION_UNAVAILABLE' });
  assert.equal(f.deliveries, 3);
  assert.equal((await f.work.detail(id)).current.state, 'accepted');
  assert.equal(f.reviews, 1);
});
