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
    "DROP INDEX one_running_run; DROP INDEX one_open_run_per_task; CREATE UNIQUE INDEX one_active_run ON runs((1)) WHERE state IN ('running','waiting_review'); DROP TABLE project_materials; DROP TABLE work_practice_feedback; DROP TABLE work_practices; DROP TABLE IF EXISTS work_references; DROP TABLE IF EXISTS work_organization; DELETE FROM schema_migrations WHERE version>=9; PRAGMA user_version=8",
  );
  db.close();
  const next = await start();
  assert.equal(next.store.schemaVersion(), 12);
  assert.deepEqual(next.store.getTask(work.id), task);
  assert.deepEqual(await request(path), accepted);
  assert.equal(next.store.db.prepare('SELECT COUNT(*) AS n FROM work_organization').get().n, 0);
  assert.equal(next.store.db.prepare('SELECT COUNT(*) AS n FROM work_references').get().n, 0);
});

test('W1 organize works independently, prevent cycles and stale moves, retain shared directory ownership', async (t) => {
  const { start, request, create } = setup(t);
  const app = await start();
  assert.deepEqual(await request('/work-organization'), []);
  const root = (await create('活动')).work.id;
  const group = (await create('宣传')).work.id;
  const item = (await create('邀请')).work.id;
  const path = (id) => '/works/' + id + '/organization';
  const metadata = (parentId, revision = 0) => ({
    parentId,
    revision,
    project: '周末',
    tags: ['活动', '活动'],
    directories: ['D:\\资料\\', 'd:/资料'],
  });
  await request(path(root), metadata(null));
  await request(path(group), metadata(root));
  const moved = await request(path(item), metadata(group));
  assert.deepEqual(moved.tags, ['活动']);
  assert.deepEqual(moved.directories, ['D:\\资料\\']);
  assert.equal(moved.revision, 1);
  await request(path(root), metadata(item, 1), 409);
  await request(path(root), { ...metadata(null, 1), project: '另一项目' }, 409);
  await request(path(group), metadata(null), 409);
  await request(path(group), metadata('work_invalid', 1), 404);
  await request(path(item), metadata(item, 1), 409);
  assert.equal((await request(path(root))).parentId, null);
  assert.equal((await request(path(group))).parentId, root);
  const index = await request('/work-organization');
  assert.equal(index.length, 3);
  assert.ok(!JSON.stringify(index).includes('instruction'));
  const { WorkOrganization } = await import('../dist/work-organization.js');
  const org = new WorkOrganization(app.store, {});
  assert.deepEqual(new Set(org.candidates('D:/资料', new Set([root, item]))), new Set([root, item]));
  assert.equal(org.project(item), '周末');
  const engineering = app.store.createTask({
    goal: '工程',
    definition_of_done: ['完成'],
    repository_path: '/fixture',
    verification_draft: { command: 'echo ok', timeout_seconds: 1 },
  });
  await request(path(engineering.id), metadata(null), 404);
  await request(path(item), metadata(engineering.id, 1), 404);
});

test('W7 W8 references pin a specific readable version, explicitly permit cross project and survive restart', async (t) => {
  const { start, request, create } = setup(t);
  const first = await start();
  const source = (await create('邀请')).work.id;
  const { work, current } = await create('预算');
  const path = '/works/' + source + '/organization';
  const ref = { workId: work.id, attemptId: current.id };
  const change = { runId: current.id, requestId: randomUUID(), packageHash: null };
  await request('/works/' + work.id + '/organization', {
    revision: 0,
    project: '费用',
    tags: [],
    directories: [],
    parentId: null,
  });
  await request(path, { revision: 0, add: ref }, 409);
  await request(path, { revision: 0, add: { ...ref, workId: source } }, 409);
  await request(
    path,
    { revision: 0, add: { ...ref, attemptId: 'run_invalid' }, allowCrossProject: true },
    409,
  );
  const attached = await request(path, { revision: 0, add: ref, allowCrossProject: true });
  assert.equal(attached.references[0].attemptId, current.id);
  await request('/works/' + work.id + '/accept', change);
  const next = await request('/works/' + work.id + '/revise', {
    ...change,
    requestId: randomUUID(),
    instruction: '加一项',
  });
  assert.notEqual(next.current.id, current.id);
  await first.close();
  const reopened = await start();
  const after = await request(path);
  assert.equal(after.references[0].attemptId, current.id);
  assert.equal(after.references[0].version, 1);
  const reverse = await request('/works/' + work.id + '/organization');
  assert.equal(reverse.backlinks[0].workId, source);
  const { WorkOrganization } = await import('../dist/work-organization.js');
  const revoked = new WorkOrganization(reopened.store, {
    detail: async () => ({ actions: [], result: null }),
  });
  assert.deepEqual(await revoked.references(source), []);
  assert.deepEqual((await revoked.inspect(source)).references, []);
  assert.deepEqual((await request(path, { revision: 1, remove: ref })).references, []);
});

for (const side of ['source', 'target']) {
  test(
    'W7 a project round trip revokes both directions and invalidates stale neighbors: ' + side,
    async (t) => {
      const { start, request, create } = setup(t);
      const app = await start();
      const source = await create('活动通知');
      const target = await create('经费说明');
      const ids = [source.work.id, target.work.id];
      const path = (id) => '/works/' + id + '/organization';
      const [from, to] = ids.map(path);
      const move = (url, project, revision, status = 200) =>
        request(url, { project, revision, tags: [], directories: [], parentId: null }, status);
      await move(from, '策划', 0);
      await move(to, '财务', 0);
      const add = { workId: target.work.id, attemptId: target.current.id };
      await request(from, { revision: 1, add, allowCrossProject: true });
      const before = ids.map((id) => app.store.getTask(id));
      const changeSource = side === 'source';
      const changed = changeSource ? from : to;
      const adjacent = changeSource ? to : from;
      const other = await request(adjacent);
      const revision = (await request(changed)).revision;
      await move(changed, '采购', revision);
      await move(changed, changeSource ? '策划' : '财务', revision + 1);
      await app.close();
      const next = await start();
      assert.deepEqual((await request(from)).references, []);
      assert.deepEqual((await request(to)).backlinks, []);
      assert.deepEqual(
        ids.map((id) => next.store.getTask(id)),
        before,
      );
      assert.equal((await request(adjacent)).revision, other.revision + 1);
      await move(adjacent, other.project, other.revision, 409);
      const current = (await request(from)).revision;
      await request(from, { revision: current, add }, 409);
      const restored = await request(from, { revision: current, add, allowCrossProject: true });
      assert.equal(restored.references[0].attemptId, add.attemptId);
    },
  );
}

for (const project of ['甲', '']) {
  test(
    'W2 W7 moving out of ' + (project || 'no project') + ' and back never restores source practices',
    async (t) => {
      const { start, request, create } = setup(t);
      const app = await start();
      const { work, current } = await create('合成周报');
      const path = '/works/' + work.id;
      const move = (revision, group, tags = []) =>
        request(path + '/organization', { revision, project: group, parentId: null, tags, directories: [] });
      await move(0, project);
      const change = () => ({ runId: current.id, requestId: randomUUID(), packageHash: null });
      await request(path + '/accept', change());
      const list = () => request(path + '/practices');
      await request(path + '/practices', { action: 'save', runId: current.id, text: '附上依据' });
      await request(path + '/practices', { action: 'save', runId: current.id, text: '标出缺项' });
      const stored = (await list()).choices;
      assert.equal(stored.length, 2);
      await move(1, project, ['周报']);
      assert.deepEqual((await list()).choices, stored);
      const use = { ...change(), practiceId: stored[0].id, instruction: '仅保留三条' };
      const revised = await request(path + '/revise', use);
      for (let i = 0; i < 100 && (await request(path)).current.state === 'running'; i++) await delay(10);
      await move(2, '乙');
      assert.deepEqual((await list()).choices, []);
      await move(3, project);
      await app.close();
      await start();
      assert.deepEqual((await list()).choices, []);
      assert.equal((await request(path + '/revise', use)).current.id, revised.current.id);
      const history = await request(path);
      assert.equal(history.history.length, 2);
      assert.equal(history.history[0].state, 'accepted');
      assert.deepEqual(history.current.practice, stored[0]);
      for (const item of stored) {
        const denied = await request(
          path + '/revise',
          {
            ...change(),
            runId: revised.current.id,
            practiceId: item.id,
            instruction: '再试一次',
          },
          409,
        );
        assert.equal(denied.code, 'PRACTICE_UNAVAILABLE');
      }
    },
  );
}

test('W2 W5 W6 W7 practices need a deliberate choice, a readable source and the same project', async (t) => {
  const { start, request, create } = setup(t);
  const app = await start();
  const source = await create('研发周报');
  const target = await create('研发周报');
  const poster = await create('活动海报');
  const path = (item) => '/works/' + item.work.id;
  const practices = (item) => path(item) + '/practices';
  const change = (item) => ({ runId: item.current.id, requestId: randomUUID(), packageHash: null });
  const assign = (item, project, revision = 0) =>
    request(path(item) + '/organization', {
      parentId: null,
      project,
      tags: [],
      directories: ['共用素材'],
      revision,
    });
  const text = '每项附依据，缺失时写待核对';
  const save = { action: 'save', runId: source.current.id, text };
  await request(practices(source), save, 409);
  await request(path(source) + '/accept', change(source));
  assert.deepEqual((await request(practices(source))).choices, []);
  await request(practices(source), { ...save, text: '  ' }, 400);
  const local = await request(practices(source), save);
  assert.equal(local.choices.length, 1);
  const another = { mode: 'demo', requestId: randomUUID(), instruction: '下周周报' };
  await request('/works', { ...another, practiceId: local.choices[0].id }, 409);
  assert.deepEqual((await request(practices(target))).choices, []);
  await assign(source, '研发');
  await assign(target, '研发');
  await assign(poster, '宣传');
  assert.deepEqual((await request(practices(target))).choices, []);
  const saved = await request(practices(source), save);
  assert.deepEqual(await request(practices(source), save), saved);
  const [practice] = saved.choices;
  assert.equal(practice.sourceRunId, source.current.id);
  assert.equal(practice.text, text);
  await request('/works', { ...another, mode: 'codex', practiceId: practice.id }, 409);
  const reused = await request('/works', { ...another, practiceId: practice.id }, 201);
  assert.equal(reused.current.practice.id, practice.id);
  assert.equal((await request(path(reused) + '/organization')).project, '研发');
  for (let tries = 0; tries < 100 && (await request(path(reused))).current.state === 'running'; tries++)
    await delay(10);
  assert.deepEqual((await request(practices(target))).choices, [practice]);
  assert.equal((await request(practices(poster))).choices.length, 0);
  const revise = { ...change(target), instruction: '只写结论', practiceId: practice.id };
  await request(path(poster) + '/revise', { ...revise, ...change(poster) }, 409);
  await request(path(target) + '/revise', { ...revise, practice: { text: '换成另一条' } }, 400);
  await request(practices(target), { action: 'disable', practiceId: practice.id }, 409);
  await request(practices(target), { action: 'rate', runId: target.current.id, rating: 'helpful' }, 409);
  await request(path(source) + '/revise', { ...change(source), instruction: '不动原版' });
  for (let tries = 0; tries < 100 && (await request(path(source))).current.state === 'running'; tries++)
    await delay(10);
  const next = await request(path(target) + '/revise', revise);
  const runId = next.current.id;
  assert.equal(next.current.practice.id, practice.id);
  const snapshot = app.store.getRun(runId).input_snapshot.task;
  assert.equal(snapshot.work.practice.text, text);
  assert.equal(snapshot.work.practice.sourceRunId, source.current.id);
  assert.ok(!snapshot.work.requirements);
  const { workPrompt } = await import('../dist/work-output.js');
  assert.match(workPrompt(snapshot), /每项附依据/);
  await request(path(target) + '/revise', { ...revise, practiceId: randomUUID() }, 409);
  let final;
  for (let tries = 0; tries < 100; tries++) {
    final = await request(path(target));
    if (final.current.state === 'ready') break;
    await delay(10);
  }
  assert.equal(final.current.state, 'ready');
  assert.ok(!final.nextRequirements.includes(text));
  const rate = { action: 'rate', runId, rating: 'helpful' };
  await request(practices(target), rate);
  await request(practices(target), rate);
  assert.equal((await request(path(target))).current.rating, 'helpful');
  assert.equal(app.store.db.prepare('select count(*) as n from work_practice_feedback').get().n, 1);
  await request(practices(target), { ...rate, rating: 'harmful' });
  assert.equal(
    (await request('/works', { ...another, practiceId: practice.id }, 201)).current.id,
    reused.current.id,
  );
  await request('/works', { ...another, requestId: randomUUID(), practiceId: practice.id }, 409);
  assert.deepEqual((await request(practices(target))).choices, []);
  await request(path(target) + '/revise', { ...revise, ...change(final) }, 409);
  assert.equal((await request(path(target) + '/revise', revise)).current.id, runId);
  await app.close();
  await start();
  const reopened = await request(path(target));
  assert.equal(reopened.current.rating, 'harmful');
  assert.equal(reopened.current.practice.text, text);
  assert.equal(reopened.history.length, 2);
  assert.equal((await request(path(source))).history[0].state, 'accepted');
  const replacement = (await request(practices(source), { ...save, text: '按项目归类' })).choices[0];
  await assign(source, '其他', 1);
  assert.deepEqual((await request(practices(target))).choices, []);
  await request(
    path(target) + '/revise',
    { ...change(final), instruction: '测试', practiceId: replacement.id },
    409,
  );
});

test('W4 W7 all references to the same version share one visibility decision per read', async (t) => {
  const { start, create, request } = setup(t);
  const { store } = await start();
  const { work, current } = await create('活动预算');
  const add = { workId: work.id, attemptId: current.id };
  for (const name of ['邀请', '海报']) {
    const from = await create(name);
    await request('/works/' + from.work.id + '/organization', { revision: 0, add });
  }
  const { WorkOrganization } = await import('../dist/work-organization.js');
  let restored = false;
  const org = new WorkOrganization(store, {
    async detail(id, runId) {
      const detail = await request('/works/' + id + '?runId=' + runId);
      if (restored) return detail;
      restored = true;
      return { ...detail, actions: [] };
    },
  });
  assert.deepEqual((await org.inspect(work.id)).backlinks, []);
  const next = (await org.inspect(work.id)).backlinks;
  assert.deepEqual(
    next.map((link) => link.version),
    [1, 1],
  );
  assert.equal(new Set(next.map((link) => link.workId)).size, 2);
  restored = false;
  assert.deepEqual((await org.inspect(work.id)).backlinks, []);
});

test('W5 W7 practices agree on source visibility and retain their own versions and text', async (t) => {
  const { start, create, request } = setup(t);
  const { store } = await start();
  const { work, current } = await create('周报');
  const path = '/works/' + work.id;
  const change = { runId: current.id, requestId: randomUUID(), packageHash: null };
  await request(path + '/accept', change);
  for (const text of ['带上出处', '分项说明']) {
    await request(path + '/practices', { action: 'save', runId: current.id, text });
  }
  const second = await request(path + '/revise', { ...change, requestId: randomUUID(), instruction: '补充' });
  for (let i = 0; i < 100 && (await request(path)).current.state === 'running'; i++) await delay(10);
  await request(path + '/accept', { ...change, runId: second.current.id, requestId: randomUUID() });
  await request(path + '/practices', { action: 'save', runId: second.current.id, text: '注明总数' });
  const { WorkPractices } = await import('../dist/work-practices.js');
  let restored = false;
  const practices = new WorkPractices(store, { project: () => '' }, (_, runId) => {
    if (runId === current.id && !restored) {
      restored = true;
      return undefined;
    }
    return { mode: 'demo', title: work.title, version: runId === current.id ? 1 : 2 };
  });
  const choices = () => practices.list(work.id).choices.map((item) => [item.version, item.text]);
  assert.deepEqual(choices(), [[2, '注明总数']]);
  assert.deepEqual(choices(), [
    [2, '注明总数'],
    [1, '分项说明'],
    [1, '带上出处'],
  ]);
  restored = false;
  assert.deepEqual(choices(), [[2, '注明总数']]);
});

test('W1 W2 new work can belong to several directories without granting access or mutating on retry', async (t) => {
  const { start, request } = setup(t);
  const first = await start();
  const input = {
    mode: 'demo',
    instruction: '整理活动安排',
    requestId: randomUUID(),
    directories: ['  C:/fixture/notes ', 'C:/fixture/site', 'c:\\fixture\\NOTES\\'],
  };
  const { work, current } = await request('/works', input, 201);
  const path = '/works/' + work.id + '/organization';
  const original = await request(path);
  assert.deepEqual(original.directories, ['C:/fixture/notes', 'C:/fixture/site']);
  assert.equal(original.revision, 1);
  assert.equal(first.store.getTask(work.id).work.directories, undefined);
  await request('/works', { ...input, directories: ['C:/different'] }, 409);
  await request(path, { ...original, directories: ['C:/fixture/renamed'] });
  await first.close();
  await start();
  const replay = await request('/works', input, 201);
  assert.equal(replay.current.id, current.id);
  assert.deepEqual((await request(path)).directories, ['C:/fixture/renamed']);
  for (const directories of [null, 'folder', [''], [12], ['bad\0path']]) {
    await request('/works', { ...input, requestId: randomUUID(), directories }, 400);
  }
  assert.equal((await request('/works')).works.length, 1);
});
