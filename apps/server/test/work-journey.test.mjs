import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../dist/app.js';

test('a short request can be revised and archived with both results readable after restarting', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'work-journey-'));
  const start = () => createApplication({ databasePath: join(dir, 'work.sqlite'), port: 0, intervalMs: 8 });
  let app = await start();
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function request(path, data) {
    const options = data
      ? {
          method: 'POST',
          headers: {
            Origin: app.origin,
            'Content-Type': 'application/json',
            'X-WorkOS-Session': (await request('/session')).session_token,
          },
          body: JSON.stringify(data),
        }
      : {};
    const response = await fetch(app.origin + '/api' + path, options);
    assert.ok(response.ok, path + ' returned ' + response.status);
    return response.json();
  }
  const list = await request('/works');
  assert.deepEqual(list.works, []);
  const example = list.examples[0];
  const input = {
    instruction: example.instruction,
    mode: 'demo',
    exampleId: example.id,
    requestId: randomUUID(),
  };
  const { work } = await request('/works', input);
  const path = '/works/' + work.id;
  const change = (current, action, instruction) =>
    request(path + '/' + action, {
      runId: current.id,
      instruction,
      packageHash: null,
      requestId: randomUUID(),
    });
  async function ready() {
    for (let i = 0; i < 100; i++) {
      const detail = await request(path);
      if (detail.current.state !== 'running') {
        assert.equal(detail.current.state, 'ready');
        assert.ok(detail.result.summary.trim());
        return detail;
      }
      await delay(25);
    }
    assert.fail('simulated work did not return a result');
  }
  const first = await ready();
  await change(first.current, 'revise', '请把重点放在最前面。');
  const second = await ready();
  assert.notEqual(second.current.id, first.current.id);
  assert.equal(second.history.length, 2);
  assert.notDeepEqual(second.result, first.result);
  await change(second.current, 'accept');
  await change(second.current, 'archive');
  await app.close();
  app = await start();
  const saved = await request(path);
  assert.ok(saved.work.archivedAt);
  assert.equal(saved.current.state, 'accepted');
  assert.deepEqual(saved.result, second.result);
  assert.deepEqual((await request(path + '?runId=' + first.current.id)).result, first.result);
  assert.equal(app.store.getReviewDecision(second.current.id), null);
  assert.notEqual(app.store.getTask(work.id).state, 'done');

  const long = await request('/works', {
    mode: 'demo',
    instruction: '周末活动'.repeat(22) + '藏在中间的Cafe\u0301' + '雨天室内'.repeat(12),
    requestId: randomUUID(),
  });
  assert.ok(!long.work.title.includes('藏在中间'));
  const lookup = (query) => request('/work-goals?q=' + encodeURIComponent(query));
  assert.deepEqual(await lookup('藏在中间 CAFÉ'), { [long.work.id]: ['藏在中间', 'café'] });
  assert.deepEqual(await lookup('没有这个词'), {});
  assert.deepEqual(await lookup(''), {});
  const history = (query) => request('/work-goals?history=1&q=' + encodeURIComponent(query));
  const search = await history('最前面 最前面 CAFÉ');
  assert.deepEqual(search, {
    goals: { [long.work.id]: ['café'] },
    revisions: { [work.id]: [{ runId: second.current.id, version: 2, words: ['最前面'] }] },
  });
  assert.deepEqual(await lookup('最前面'), {});
  assert.deepEqual(await history(''), { goals: {}, revisions: {} });
});
