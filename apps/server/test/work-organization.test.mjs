import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../dist/app.js';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'work-organization-'));
  const databasePath = join(dir, 'test.sqlite');
  let app;
  t.after(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function start() {
    app = await createApplication({ databasePath, intervalMs: 3, port: 0 });
    return app;
  }
  async function request(path, body, status = 200) {
    const response = await fetch(
      app.origin + '/api' + path,
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: {
              Origin: app.origin,
              'Content-Type': 'application/json',
              'X-WorkOS-Session': (await request('/session')).session_token,
            },
            body: JSON.stringify(body),
          },
    );
    assert.equal(response.status, status, path);
    return response.json();
  }
  async function create(instruction) {
    const { work } = await request('/works', { mode: 'demo', instruction, requestId: randomUUID() }, 201);
    for (let i = 0; i < 100; i++) {
      const detail = await request('/works/' + work.id);
      if (detail.current.state === 'ready') return detail;
      await delay(10);
    }
    assert.fail('demo did not produce a draft');
  }
  return { start, request, create, databasePath };
}

test('W1 W8 v8 work gains grouping without changing its goal, revision or decision', async (t) => {
  const { start, request, create, databasePath } = setup(t);
  const first = await start();
  const { work, current } = await create('活动');
  const path = '/works/' + work.id;
  const accepted = await request(path + '/accept', {
    runId: current.id,
    requestId: randomUUID(),
    packageHash: null,
  });
  const task = first.store.getTask(work.id);
  await first.close();
  const db = new DatabaseSync(databasePath);
  db.exec(
    'DROP TABLE IF EXISTS work_references; DROP TABLE IF EXISTS work_organization; DELETE FROM schema_migrations WHERE version=9; PRAGMA user_version=8',
  );
  db.close();
  const next = await start();
  assert.equal(next.store.schemaVersion(), 9);
  assert.deepEqual(next.store.getTask(work.id), task);
  assert.deepEqual(await request(path), accepted);
  assert.equal(next.store.db.prepare('SELECT COUNT(*) AS n FROM work_organization').get().n, 0);
  assert.equal(next.store.db.prepare('SELECT COUNT(*) AS n FROM work_references').get().n, 0);
});
