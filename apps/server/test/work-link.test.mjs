import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../dist/app.js';

test('a revocable local handoff binds only the chosen version and never carries the browser session', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-link-'));
  const start = () => createApplication({ port: 0, databasePath: join(dir, 'work.db'), intervalMs: 3 });
  let app = await start();
  t.after(() => app.close());
  const get = async (route) => (await fetch(app.origin + '/api' + route)).json();
  const send = async (route, data) =>
    fetch(app.origin + '/api' + route, {
      method: 'POST',
      headers: {
        Origin: app.origin,
        'Content-Type': 'application/json',
        'X-WorkOS-Session': (await get('/session')).session_token,
      },
      body: JSON.stringify(data),
    });
  const create = async (instruction) => {
    const response = await send('/works', { mode: 'demo', instruction, requestId: randomUUID() });
    const { work } = await response.json();
    const route = '/works/' + work.id;
    for (let i = 0; i < 120; i++) {
      const view = await get(route);
      if (view.current.state === 'ready') return { route, view };
      await delay(10);
    }
    assert.fail('demo did not finish');
  };
  const { route, view } = await create('虚构的晚间图书会');
  const runId = view.current.id;
  const path = route + '/link';
  const issue = async (includeResult) => {
    const response = await send(path, {
      runId,
      action: 'issue',
      requestId: randomUUID(),
      packageHash: null,
      includeResult,
    });
    assert.equal(response.status, 200);
    const link = await response.json();
    assert.equal(Object.hasOwn(link, 'session_token'), false);
    assert.equal(JSON.stringify(link).includes('虚构的晚间图书会'), false);
    return link;
  };
  const missing = await fetch(app.origin + '/api' + path, { method: 'POST' });
  assert.equal(missing.status, 403);
  const cli = async (link, ...args) => {
    const file = join(dir, 'access.json');
    writeFileSync(file, JSON.stringify(link));
    const command = await promisify(execFile)(
      process.execPath,
      [resolve('tools/aw.mjs'), ...args, '--link', file],
      { windowsHide: true },
    ).catch((e) => e);
    assert.ok(command.stdout);
    return JSON.parse(command.stdout);
  };
  const readOnly = await issue(false);
  const info = await cli(readOnly, 'current');
  assert.equal(info.workId, view.work.id);
  assert.equal(info.attemptId, runId);
  assert.equal(info.status, 'ok');
  assert.notEqual((await cli(readOnly, 'read', runId)).status, 'ok');
  const grant = await issue(true);
  assert.notEqual((await cli(readOnly, 'current')).status, 'ok');
  const copy = await cli(grant, 'read', runId);
  assert.deepEqual(copy.result, view.result);
  const other = await create('另一场活动');
  const attach = async (url, dirs) => {
    const request = await send(url + '/organization', {
      revision: 0,
      parentId: null,
      project: '活动',
      tags: [],
      directories: dirs,
    });
    assert.equal(request.status, 200);
  };
  await attach(route, ['活动资料', '设计稿']);
  await attach(other.route, ['设计稿']);
  const otherId = other.view.current.id;
  assert.equal(
    (
      await send(route + '/organization', {
        revision: 1,
        add: { workId: other.view.work.id, attemptId: otherId },
      })
    ).status,
    200,
  );
  const second = await send(other.route + '/link', {
    action: 'issue',
    runId: otherId,
    requestId: randomUUID(),
    packageHash: null,
    includeResult: true,
  });
  assert.equal(second.status, 200);
  const source = join(dir, 'other.awlink');
  writeFileSync(source, JSON.stringify(await second.json()));
  const find = (...args) => cli(grant, ...args, '--link', source);
  assert.equal((await find('current', '--directory', '设计稿')).status, 'ambiguous');
  assert.equal((await find('current', '--directory', '不存在')).status, 'unbound');
  const hit = await find('current', '--directory', '活动资料');
  assert.equal(hit.workId, view.work.id);
  assert.equal(hit.references.length, 2);
  assert.equal((await find('show', view.work.id)).references[1].attemptId, otherId);
  assert.deepEqual((await find('read', otherId)).result, other.view.result);
  assert.equal((await cli(grant, 'current')).references.length, 1);
  assert.equal(
    (
      await send(route + '/organization', {
        revision: 2,
        remove: { workId: other.view.work.id, attemptId: otherId },
      })
    ).status,
    200,
  );
  assert.equal((await find('show', view.work.id)).references.length, 1);
  assert.notEqual((await cli(grant, 'show', other.view.work.id)).status, 'ok');
  assert.notEqual((await cli(grant, 'read', other.view.current.id)).status, 'ok');
  assert.equal((await get(path + '?runId=' + runId)).active, true);
  assert.equal((await send(path, { action: 'revoke', runId })).status, 200);
  assert.notEqual((await cli(grant, 'current')).status, 'ok');
  const after = await issue(true);
  await app.close();
  app = await start();
  assert.notEqual((await cli({ ...after, port: Number(new URL(app.origin).port) }, 'current')).status, 'ok');
  assert.equal((await get(route)).history.length, 1);
});

test('a new operator can discover the read-only protocols before providing any authorization', async () => {
  const run = promisify(execFile);
  const help = await run(process.execPath, [resolve('tools/aw.mjs'), '--help'], { windowsHide: true });
  assert.match(help.stdout, /--link/);
  assert.match(help.stdout, /--directory/);
  assert.match(help.stdout, /--pack/);
  assert.match(help.stdout, /trace/);
  assert.match(help.stdout, /不可撤回/);
});
