import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../dist/app.js';

test('W1 W2 W5 W6 W7 handoff freezes one attempt and a new process reads only the authorized result', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-handoff-'));
  const start = () => createApplication({ databasePath: join(dir, 'test.sqlite'), intervalMs: 5, port: 0 });
  let service = await start();
  t.after(async () => {
    await service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function api(path, input, status = 200) {
    const res = await fetch(
      service.origin + '/api/' + path,
      input
        ? {
            method: 'POST',
            headers: {
              Origin: service.origin,
              'Content-Type': 'application/json',
              'X-WorkOS-Session': (await api('session')).session_token,
            },
            body: JSON.stringify(input),
          }
        : {},
    );
    assert.equal(res.status, status, path);
    return res.json();
  }
  const input = { mode: 'demo', instruction: '准备社区放映邀请', requestId: randomUUID() };
  const create = await api('works', input, 201);
  const id = create.work.id;
  const url = 'works/' + id;
  const handoff = url + '/handoff';
  const change = (runId, extra = {}) => ({ runId, requestId: randomUUID(), packageHash: null, ...extra });
  async function ready() {
    for (let i = 0; i < 100; i++) {
      const current = await api(url);
      if (current.current.state === 'ready') return current;
      await delay(12);
    }
    assert.fail('work did not finish');
  }
  const first = await ready();
  await api(url + '/revise', change(first.current.id, { instruction: '后续预算不超过500元' }));
  const second = await ready();
  const revision = change(second.current.id, { instruction: '改成表格', sourceRunId: first.current.id });
  await api(url + '/revise', revision);
  const third = await ready();
  const runId = third.current.id;
  await api(url + '/accept', change(runId));
  const body = change(runId);
  const preview = await api(handoff + '?runId=' + runId);
  assert.equal(preview.snapshot.goal, '准备社区放映邀请');
  assert.equal(preview.snapshot.requirements, '后续预算不超过500元');
  assert.equal(preview.snapshot.instruction, '改成表格');
  assert.equal(preview.snapshot.nextRequirements, '后续预算不超过500元\n改成表格');
  assert.equal(preview.snapshot.parentRunId, first.current.id);
  assert.equal(preview.snapshot.attemptNumber, 3);
  assert.equal(preview.snapshot.parentVersion, 1);
  assert.equal(preview.snapshot.revision, 3);
  assert.deepEqual(
    preview.snapshot.decisions.map((d) => d.state),
    ['retained', 'retained', 'accepted'],
  );
  assert.deepEqual(preview.snapshot.references, []);
  assert.deepEqual(preview.results, {});
  assert.deepEqual(
    preview.trace.map((f) => f.kind),
    ['attempt.started', 'execution.ended', 'review.decided'],
  );
  const trace = await api(url + '/trace');
  assert.equal(trace.workId, id);
  assert.equal(trace.attemptId, runId);
  assert.deepEqual(trace.events, preview.trace);
  const [received, ended, decided] = trace.events;
  assert.deepEqual(trace.links, [
    { kind: 'requestedBy', eventId: received.id, requestId: revision.requestId },
    { kind: 'revisedFrom', eventId: received.id, workId: id, attemptId: first.current.id },
    { kind: 'decisionOn', eventId: decided.id, workId: id, attemptId: runId },
  ]);
  assert.deepEqual(trace.activities, [
    { kind: 'demo', startEventId: null, endEventId: ended.id, durationMs: null },
    {
      kind: 'review',
      startEventId: ended.id,
      endEventId: decided.id,
      durationMs: Date.parse(decided.at) - Date.parse(ended.at),
    },
  ]);
  assert.equal(trace.unavailable, 0);
  const initial = await api(url + '/trace?runId=' + first.current.id);
  assert.equal(initial.attemptId, first.current.id);
  assert.equal(initial.links[0].requestId, input.requestId);
  assert.doesNotMatch(JSON.stringify(trace), /放映邀请|改成表格|后续预算|base64|outputs|operation_id/);
  await api(url + '/trace?runId=wrong_run', undefined, 404);
  await api(url + '/trace?runId=', undefined, 400);
  await api(url + '/trace?runId=' + runId + '&runId=' + first.current.id, undefined, 400);
  await api(url + '/trace?after=1', undefined, 400);
  const source = url + '/source';
  const original = await api(source + '?runId=' + first.current.id);
  assert.equal(original.attemptId, first.current.id);
  assert.equal(original.version, 1);
  assert.equal((await api(source + '?runId=' + runId)).version, 3);
  await api(source + '?runId=' + first.current.id + '&runId=' + runId, undefined, 400);
  await api(source + '?runId=' + runId + '&runId=' + first.current.id, undefined, 400);
  await api(source + '?runId=' + runId + '&after=1', undefined, 400);
  await api(source + '?runId=', undefined, 400);
  await api(source + '?runId=%20', undefined, 400);
  await api(source, undefined, 400);
  await api(source + '?runId=wrong_run', undefined, 404);
  for (const blocked of [
    'input_snapshot',
    'source_path',
    'workspace_path',
    'session_token',
    '模拟开始',
    'base64',
  ])
    assert.ok(!JSON.stringify(preview).includes(blocked));
  await api(handoff, undefined, 400);
  await api(handoff + '?runId=wrong_run', undefined, 404);
  await api(handoff, { ...body, packageHash: '0'.repeat(64) }, 409);
  const pack = await api(handoff, body);
  assert.deepEqual(pack.results[runId], third.result);
  assert.deepEqual(await api(handoff, body), pack);
  assert.equal((await api(url)).history.length, 3);
  const firstPack = await api(handoff, change(first.current.id));
  assert.equal(firstPack.snapshot.revision, 1);
  assert.equal(firstPack.snapshot.attemptNumber, 1);
  assert.equal(firstPack.snapshot.parentVersion, undefined);
  assert.deepEqual(firstPack.snapshot.decisions, [{ attemptId: first.current.id, state: 'retained' }]);
  assert.deepEqual(Object.keys(firstPack.results), [first.current.id]);
  await service.close();
  service = await start();
  assert.deepEqual(await api(url + '/trace'), trace);
  assert.deepEqual(await api(url + '/trace?runId=' + first.current.id), initial);
  assert.deepEqual(await api(handoff + '?runId=' + runId), preview);
  assert.deepEqual(await api(handoff, body), pack);
  const save = (arg, name = 'third') => {
    const path = join(dir, name + '.aw.json');
    writeFileSync(path, JSON.stringify(arg));
    return path;
  };
  const file = save(pack),
    other = save(firstPack, 'first');
  const { queryHandoff, resolveHandoff } = await import('../dist/work-handoff.js');
  function cli(args, status = 'ok') {
    const run = spawnSync(process.execPath, [resolve('tools/aw.mjs'), ...args, '--json'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(run.status, status === 'ok' ? 0 : 2, run.stderr);
    const parsed = JSON.parse(run.stdout);
    assert.equal(parsed.status, status);
    return parsed;
  }
  for (const [args, query] of [
    [['current'], { op: 'current' }],
    [['show', id], { op: 'show', workId: id }],
    [['read', runId], { op: 'read', ref: runId }],
    [['trace', id, '--after', '1'], { op: 'trace', workId: id, after: 1 }],
  ]) {
    const result = cli(['--pack', file, ...args]);
    assert.deepEqual(result, queryHandoff(pack, query));
    assert.deepEqual(result, resolveHandoff([pack], query));
  }
  assert.deepEqual(cli(['read', runId, '--pack', file]).result, third.result);
  assert.equal(cli(['current', '--pack', file]).results, undefined);
  assert.equal(cli(['trace', id, '--pack', file, '--after', '1']).events.length, 2);
  cli(['read', first.current.id, '--pack', file], 'unavailable');
  cli(['trace', id, '--attempt', first.current.id, '--pack', file], 'unavailable');
  cli(['show', 'work_other', '--pack', file], 'unavailable');
  cli(['accept', id, '--pack', file], 'invalid_query');
  cli(['trace', id, '--after', '1.5', '--pack', file], 'invalid_query');
  cli(['current'], 'unbound');
  assert.equal(cli(['current', '--pack', file, '--pack', other], 'ambiguous').choices.length, 2);
  cli(['current', '--pack', join(dir, 'test.sqlite')], 'invalid_pack');
  const fact = pack.trace[0];
  const revisit = (trace) => queryHandoff({ ...pack, trace }, { op: 'trace', workId: id });
  const asked = {
    ...fact,
    id: 'q',
    seq: 4,
    kind: 'question.opened',
    ref: 'q1',
    blocking: true,
    source: 'adapter',
  };
  const answered = { ...asked, id: 'a', seq: 9, kind: 'question.closed', replyTo: 'q', outcome: 'answered' };
  delete answered.blocking;
  assert.deepEqual(revisit([fact, fact, asked, answered]).events, [fact, asked, answered]);
  for (const bad of [
    { ...asked, source: 'workbench' },
    { ...asked, kind: 'made.up' },
    { ...asked, id: 'another', seq: 1 },
    { ...answered, replyTo: 'other' },
    { ...answered, outcome: 'allowed' },
    { ...pack.trace.at(-1), resultRef: first.current.id },
    { ...pack.trace.at(-1), at: '2026-02-31T00:00:00Z' },
  ])
    assert.equal(revisit([fact, bad]).status, 'invalid_pack');
  cli(
    [
      'current',
      '--pack',
      save({ ...pack, snapshot: { ...pack.snapshot, status: 'wrong', session: 'private' } }),
    ],
    'invalid_pack',
  );
  cli(
    ['current', '--pack', save({ ...pack, snapshot: { ...pack.snapshot, mode: 'codex', state: 'ready' } })],
    'invalid_pack',
  );
  cli(['current', '--pack', save({ ...pack, results: firstPack.results })], 'invalid_pack');
  cli(
    [
      'current',
      '--pack',
      save({ ...pack, trace: [...pack.trace, { ...pack.trace[0], at: '2025-01-01T00:00:00Z' }] }),
    ],
    'invalid_pack',
  );
  cli(
    ['current', '--pack', save({ ...pack, results: { [runId]: { summary: '', outputs: [] } } })],
    'invalid_pack',
  );
});

test('W5 W7 a cancelled attempt and a failed preparation count differently in the handoff', async () => {
  const { projectHandoff, queryHandoff } = await import('../dist/work-handoff.js');
  const run = {
    task_id: 'work_sample',
    id: 'fourth',
    created_at: '2026-12-26T01:00:00Z',
    state: 'running',
    input_snapshot: {
      task: {
        revision: 5,
        goal: '写邀请',
        work: { mode: 'demo', instruction: '改成表格', parentRunId: 'third' },
      },
    },
  };
  const history = [
    { id: 'first', state: 'retained' },
    { id: 'second', state: 'cancelled' },
    { id: 'third', state: 'retained' },
    { id: 'fourth', state: 'running' },
  ];
  const pack = projectHandoff(run, history, {});
  const read = (snapshot) => queryHandoff({ ...pack, snapshot }, { op: 'current' });
  const current = read(pack.snapshot);
  assert.equal(current.status, 'ok');
  assert.equal(current.revision, 5);
  assert.equal(current.attemptNumber, 4);
  assert.equal(current.parentVersion, 3);
  const legacy = { ...pack.snapshot };
  delete legacy.attemptNumber;
  delete legacy.parentVersion;
  assert.equal(read(legacy).status, 'ok');
  assert.equal(read(legacy).attemptNumber, undefined);
  assert.equal(read(legacy).parentVersion, undefined);
  for (const change of [
    { attemptNumber: 1 },
    { attemptNumber: 2.5 },
    { parentRunId: 'fourth' },
    { parentRunId: 'unknown' },
    { parentRunId: undefined },
    { parentVersion: 0 },
    { parentVersion: 1 },
    { parentVersion: 3.5 },
    { parentVersion: 4 },
  ])
    assert.equal(read({ ...pack.snapshot, ...change }).status, 'invalid_pack', JSON.stringify(change));
});

test('W6 W7 offline handoff refuses conflicting evidence but preserves sparse, unmodified history', async () => {
  const { projectHandoff, queryHandoff } = await import('../dist/work-handoff.js');
  const workId = 'work_sample',
    attemptId = 'run_sample',
    at = '2026-12-26T01:00:00Z';
  const run = {
    task_id: workId,
    id: attemptId,
    created_at: at,
    finished_at: at,
    state: 'completed',
    input_snapshot: {
      task: { revision: 2, goal: '安排活动', work: { mode: 'codex', instruction: '补上预算' } },
    },
  };
  const history = [
    { id: 'older', state: 'retained' },
    { id: attemptId, state: 'accepted' },
  ];
  const base = projectHandoff(
    run,
    history,
    {
      sealedAt: at,
      readyAt: at,
      decidedAt: at,
      sealedOrder: 8,
      decisionOrder: 11,
      released: true,
      interactions: [
        { sequence: 1, opened: true, fact: { kind: 'question', id: 'q1', at, blocking: true } },
        { sequence: 2, opened: false, fact: { kind: 'question', id: 'q1', at, outcome: 'answered' } },
      ],
    },
    { summary: '预算', outputs: [{ name: '预算.txt', mimeType: 'text/plain', base64: 'MTAw' }] },
  );
  const read = (p) => queryHandoff(p, { op: 'trace', workId });
  assert.deepEqual(read(base).events, base.trace);
  assert.deepEqual(
    queryHandoff(base, { op: 'trace', workId, after: 16 }).events.map((e) => e.seq),
    [17, 22],
  );
  const repeated = structuredClone(base);
  repeated.trace.push(Object.fromEntries(Object.entries(repeated.trace[0]).reverse()));
  assert.deepEqual(read(repeated), read(base));
  const { projectWorkTrace } = await import('../dist/work-trace.js');
  const trace = projectWorkTrace(repeated, 'original');
  assert.deepEqual(trace.events, base.trace);
  assert.deepEqual(trace.links[1], {
    kind: 'replyTo',
    eventId: attemptId + '_4',
    targetEventId: attemptId + '_2',
  });
  assert.throws(
    () =>
      projectWorkTrace(
        { ...base, trace: [...base.trace, { ...base.trace[0], summary: '冲突' }] },
        'original',
      ),
    { code: 'WORK_TRACE_CONFLICT' },
  );
  const cyclic = projectWorkTrace(
    { ...base, snapshot: { ...base.snapshot, parentRunId: attemptId } },
    'original',
    attemptId,
  );
  assert.equal(cyclic.unavailable, 1);
  assert.ok(!cyclic.links.some((link) => link.kind === 'revisedFrom'));
  const missing = projectWorkTrace(base);
  assert.equal(missing.unavailable, 1);
  assert.ok(!missing.links.some((link) => link.kind === 'requestedBy'));
  const skewed = structuredClone(base);
  skewed.trace[2].at = '2026-12-26T00:59:59Z';
  assert.equal(projectWorkTrace(skewed).activities[0].durationMs, null);
  const legacy = structuredClone(base);
  legacy.trace = legacy.trace.filter((f) => f.kind !== 'execution.ended');
  assert.equal(read(legacy).status, 'ok');
  const historical = projectHandoff(run, history, {});
  assert.equal(queryHandoff(historical, { op: 'current' }).state, 'accepted');
  const absent = { ...historical, trace: [] };
  assert.equal(queryHandoff(absent, { op: 'current' }).state, 'accepted');
  for (const [label, mutate] of [
    ['v1 does not accept causes', (p) => (p.trace[0].cause = 'original')],
    [
      'v1 does not accept new kinds',
      (p) => p.trace.splice(3, 0, { ...p.trace[0], kind: 'material.provided', id: 'm', seq: 9 }),
    ],
    ['no events cannot carry results', (p) => (p.trace = [])],
    ['no starting event', (p) => p.trace.shift()],
    ['extra event field', (p) => (p.trace[1].private = 'hidden')],
    ['extra result field', (p) => (p.results[attemptId].private = 'hidden')],
    ['extra file field', (p) => (p.results[attemptId].outputs[0].private = 'hidden')],
    ['start belongs to another attempt', (p) => (p.trace[0].ref = 'older')],
    ['seal belongs to another attempt', (p) => (p.trace[3].ref = 'older')],
    ['reopen a closed question', (p) => p.trace.splice(3, 0, { ...p.trace[1], id: 'dup', seq: 6 })],
    [
      'reuse the same request as a permission',
      (p) => p.trace.splice(2, 0, { ...p.trace[1], id: 'dup', seq: 3, kind: 'permission.opened' }),
    ],
    [
      'new question after execution ended',
      (p) => p.trace.splice(5, 0, { ...p.trace[1], id: 'late', ref: 'q2', seq: 19 }),
    ],
    [
      'reply consumed twice',
      (p) => p.trace.splice(3, 0, { ...p.trace[2], id: 'dup', seq: 7, outcome: 'expired' }),
    ],
    ['no seal', (p) => p.trace.splice(3, 1)],
    [
      'two execution outcomes',
      (p) => p.trace.splice(5, 0, { ...p.trace[4], id: 'dup', seq: 18, outcome: 'failed' }),
    ],
    ['unknown release', (p) => (p.trace[4].resources = 'unknown')],
    ['failed but accepted', (p) => (p.trace[4].outcome = 'failed')],
    ['conflicting approval', (p) => (p.trace[5].outcome = 'rejected')],
    ['a later decision contradicts the current version', (p) => p.snapshot.decisions.reverse()],
    ['two decisions', (p) => p.snapshot.decisions.push({ attemptId, state: 'rejected' })],
    ['snapshot disagrees', (p) => (p.snapshot.state = 'failed')],
    ['extra package data', (p) => (p.extra = 1)],
  ]) {
    const changed = structuredClone(base);
    mutate(changed);
    assert.equal(read(changed).status, 'invalid_pack', label);
  }
});
