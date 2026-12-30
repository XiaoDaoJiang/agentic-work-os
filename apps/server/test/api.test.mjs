import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { createApplication } from '../dist/app.js';
import { parseTaskInput, parseStartInput } from '../dist/contracts.js';

const valid = { goal: 'A fixture task', definition_of_done: ['Observable outcome'], repository_path: 'C:\\disposable\\not-opened', verification_draft: { command: 'DO_NOT_RUN', timeout_seconds: 60 } };
async function setup(t, intervalMs = 25) {
  const dir = mkdtempSync(join(tmpdir(), 'workos-api-'));
  const databasePath = join(dir, 'test.sqlite');
  const app = await createApplication({ databasePath, port: 0, intervalMs });
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const { session_token } = await (await fetch(`${app.origin}/api/session`)).json();
  const headers = { Origin: app.origin, 'X-WorkOS-Session': session_token, 'Content-Type': 'application/json' };
  async function request(path, method = 'GET', value, custom = {}) {
    // Raw HTTP is intentional: fetch can replace forbidden Host/Fetch Metadata headers.
    return new Promise((resolve, reject) => {
      const req = httpRequest(app.origin + path, { method, headers: { ...headers, ...custom } }, response => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => {
          try { resolve({ status: response.statusCode, data: JSON.parse(Buffer.concat(chunks).toString()), response }); }
          catch (error) { reject(error); }
        });
      });
      req.on('error', reject);
      req.end(value === undefined ? undefined : JSON.stringify(value));
    });
  }
  const create = async (input = valid) => (await request('/api/tasks', 'POST', input)).data;
  const start = async (id, scenario = 'success', request_id = randomUUID()) => request(`/api/tasks/${id}/runs`, 'POST', { execution_mode: 'mock', scenario, request_id });
  return { app, databasePath, dir, headers, request, create, start };
}

test('the everyday entry needs only a request and shares the existing local and concurrency boundaries', async t => {
  const {app, request, create, start, dir} = await setup(t, 5000);
  const input = {mode:'demo',instruction:'给我一份雨天读书计划', requestId:randomUUID()};
  for (const headers of [{'X-WorkOS-Session':'incorrect'},{Origin:'https://elsewhere.invalid'}]) {
    assert.equal((await request('/api/works','POST',input,headers)).status,403);
  }
  assert.equal((await request('/api/works','POST',{...input,mode:'codex'})).status,403);
  assert.equal((await request('/api/works','POST',{...input,instruction:' '})).status,400);
  assert.equal((await request('/api/works','POST',{...input,repository_path:dir})).status,400);
  assert.equal(app.store.listRuns().length,0);
  const engineering = await create();
  const created = await request('/api/works','POST',input);
  assert.equal(created.status,201);
  const {work,current}=created.data;
  assert.equal(work.mode,'demo');
  assert.equal((await request('/api/works','POST',input)).data.current.id,current.id);
  assert.equal((await start(engineering.id)).status,409);
  assert.equal((await request('/api/tasks/'+work.id,'PATCH',valid)).status,404);
  assert.equal((await start(work.id)).status,404);
  assert.equal((await request('/api/runs/'+current.id+'/cancel','POST',{})).status,404);
  assert.deepEqual((await request('/api/tasks')).data.map(item=>item.id),[engineering.id]);
  assert.deepEqual((await request('/api/runs')).data,[]);
  const stopped=await request('/api/works/'+work.id+'/cancel','POST',{requestId:randomUUID(),runId:current.id,packageHash:null});
  assert.equal(stopped.data.current.state,'cancelled');
  assert.equal((await start(engineering.id)).status,201);
  assert.equal((await request('/api/works')).data.busy,true);
  assert.equal((await request('/api/works','POST',{...input,requestId:randomUUID()})).status,409);
});
async function eventually(fn) {
  const end = Date.now() + 5000;
  while (Date.now() < end) { const value = await fn(); if (value) return value; await new Promise(r => setTimeout(r, 10)); }
  assert.fail('Expected condition did not become true within 5 seconds');
}

test('text submission lookup only accepts a request id and never starts work', async t => {
  const {app, request} = await setup(t);
  const path = '/api/work-submissions/' + randomUUID();
  assert.deepEqual((await request(path)).data, {status:'absent'});
  assert.equal((await request('/api/work-submissions/short')).status, 400);
  assert.equal((await request(path + '?project=other')).status, 400);
  assert.equal((await request(path, 'POST', {})).status, 404);
  assert.equal((await request(path, 'GET', undefined, {Origin:'https://elsewhere.invalid'})).status, 403);
  assert.equal(app.store.listTasks().length, 0);
});

test('all required input fields and invalid payload shapes are rejected explicitly', () => {
  for (const key of Object.keys(valid)) {
    const missing = { ...valid }; delete missing[key];
    assert.throws(() => parseTaskInput(missing), e => e.status === 400 && Object.keys(e.fields).some(k => k.startsWith(key)));
  }
  for (const value of [null, [], {}, { ...valid, goal: '  ' }, { ...valid, definition_of_done: [''] },
    { ...valid, repository_path: '../relative' }, { ...valid, repository_path: '/bad\npath' },
    { ...valid, verification_draft: { command: 'echo hello', timeout_seconds: Infinity } },
    { ...valid, state: 'done' }]) assert.throws(() => parseTaskInput(value), {status:400,code:'INVALID_INPUT'});
  assert.equal(parseTaskInput(valid).repository_path, valid.repository_path);
  assert.equal(parseTaskInput({ ...valid, repository_path: '/tmp/never-read' }).repository_path, '/tmp/never-read');
  assert.throws(() => parseStartInput({ execution_mode: 'mock', scenario: ['success'], request_id: 'valid-request' }));
});

test('project creation retries preserve one draft without replacing edits or merging new intent', async t => {
  const { app, request, create } = await setup(t);
  const input = { ...valid, request_id: randomUUID() };
  const save = (value) => request('/api/tasks', 'POST', value);
  const initial = await save(input);
  assert.equal(initial.status, 201);
  const task = initial.data;
  assert.ok(!('request_id' in task));
  const retried = await save({ ...input, goal: '  ' + valid.goal });
  assert.deepEqual(retried.data, task);
  assert.equal((await save({ ...input, repository_path: '/tmp/other' })).status, 409);
  assert.equal((await save({ ...input, verification_draft: { ...valid.verification_draft, command: 'other' } })).status, 409);
  assert.equal((await save({ ...input, request_id: 'not-a-uuid' })).status, 400);
  assert.equal((await request('/api/tasks/' + task.id, 'PATCH', input)).status, 400);
  assert.equal((await request('/api/tasks', 'GET')).data.length, 1);
  const changed = await request('/api/tasks/' + task.id, 'PATCH', { ...valid, goal: 'Revised task' });
  assert.equal(changed.status, 200);
  assert.equal((await save(input)).status, 409);
  assert.deepEqual(app.store.getTask(task.id), changed.data);
  const next = await create({ ...valid, request_id: randomUUID() });
  assert.notEqual(task.id, next.id);
  assert.notEqual(next.id, (await create()).id);
  assert.equal((await request('/api/tasks')).data.length, 3);
});

test('a stale form cannot overwrite a newer project path or goal', async t => {
  const { request, create } = await setup(t);
  const task = await create();
  const path = '/api/tasks/' + task.id;
  const save = (data, revision) => request(path, 'PATCH', data, { 'X-WorkOS-Task-Revision': revision });
  const saved = await save({ ...valid, goal: 'Other', repository_path: '/tmp/other' }, '1');
  assert.equal(saved.status, 200);
  assert.equal((await save({ ...valid, goal: 'First' }, '1')).status, 409);
  assert.equal((await save(valid, 'bad')).status, 400);
  assert.deepEqual((await request(path)).data, saved.data);
  assert.equal((await save(valid, '2')).status, 200);
});

test('stale project starts fail for new and previously saved drafts while accepted requests replay', async t => {
  const { app, request, create } = await setup(t, 500);
  const start = (id, request_id, version) => request('/api/tasks/' + id + '/runs', 'POST',
    { execution_mode: 'mock', scenario: 'success', request_id }, { 'X-WorkOS-Task-Revision': version });
  const requestId = randomUUID();
  const task = await create({ ...valid, request_id: requestId });
  const edit = goal => request('/api/tasks/' + task.id, 'PATCH', { ...valid, goal });
  await edit('new target');
  for (const key of [requestId, randomUUID()]) {
    const stale = await start(task.id, key, '1');
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'TASK_CHANGED');
  }
  for (const bad of ['0', 'NaN', '1.5', '9007199254740992']) {
    assert.equal((await start(task.id, randomUUID(), bad)).status, 400);
  }
  assert.equal(app.store.listRuns().length, 0);
  const fresh = randomUUID();
  const started = await start(task.id, fresh, '2');
  assert.equal(started.status, 201);
  await edit('changed after accepting start');
  const replay = await start(task.id, fresh, '2');
  assert.equal(replay.status, 200);
  assert.equal(replay.data.run.id, started.data.run.id);
  assert.equal(replay.data.run.input_snapshot.task.goal, 'new target');
  assert.equal((await start(task.id, fresh, '3')).status, 409);
  assert.equal(app.store.listRuns().length, 1);
});

test('server returns field errors; Task edit is persisted without mutating Run input', async t => {
  const { create, start, request } = await setup(t, 500);
  const invalid = await request('/api/tasks', 'POST', {});
  assert.equal(invalid.status, 400); assert.ok(invalid.data.fields.goal);
  const task = await create(); const first = await start(task.id);
  assert.equal(first.status, 201);
  const edited = await request(`/api/tasks/${task.id}`, 'PATCH', { ...valid, goal: 'Updated task' });
  assert.equal(edited.data.revision, 2);
  assert.equal((await request(`/api/runs/${first.data.run.id}`)).data.input_snapshot.task.goal, valid.goal);
  assert.equal((await request(`/api/tasks/${task.id}`)).data.goal, 'Updated task');
});

test('parallel requests: exactly one active Run; same-key retry and cross-task conflict', async t => {
  const { create, start, request } = await setup(t, 1000);
  const first = await create(); const second = await create({ ...valid, goal: 'Other task' });
  const results = await Promise.all(Array.from({ length: 16 }, () => start(first.id)));
  assert.equal(results.filter(r => r.status === 201).length, 1);
  assert.equal(results.filter(r => r.status === 409 && r.data.code === 'ACTIVE_RUN').length, 15);
  assert.equal((await start(second.id)).status, 409);
  const active = (await request('/api/runs')).data[0];
  await request(`/api/runs/${active.id}/cancel`, 'POST', {});
  const key = randomUUID();
  const replay = await Promise.all(Array.from({ length: 8 }, () => start(first.id, 'success', key)));
  assert.equal(new Set(replay.map(r => r.data.run.id)).size, 1);
  assert.equal(replay.filter(r => r.status === 201).length, 1);
  assert.equal((await start(second.id, 'success', key)).data.code, 'IDEMPOTENCY_CONFLICT');
});

for (const [scenario, state] of [['success', 'succeeded'], ['failure', 'failed'], ['cancel', 'cancelled']]) {
  test(`deterministic ${scenario}: logs arrive progressively, persist, and never mark Task done`, async t => {
    const { app, databasePath, request, create, start, dir } = await setup(t, 50);
    const marker = join(dir, 'verification-must-not-run');
    const task = await create({ ...valid, verification_draft: { command: `node -e "require('fs').writeFileSync('${marker}','BAD')"`, timeout_seconds: 60 } });
    const { data: { run } } = await start(task.id, scenario);
    const initial = (await request(`/api/runs/${run.id}/logs`)).data;
    const during = await eventually(async () => {
      const current = (await request(`/api/runs/${run.id}`)).data;
      const logs = (await request(`/api/runs/${run.id}/logs`)).data;
      return current.state === 'running' && logs.length > initial.length && logs;
    });
    assert.ok(during.length > initial.length);
    await eventually(async () => (await request(`/api/runs/${run.id}`)).data.state === state);
    const logs = (await request(`/api/runs/${run.id}/logs`)).data;
    assert.ok(logs.every(x => x.execution_mode === 'mock'));
    assert.deepEqual(logs.map(x => x.sequence), logs.map((_, i) => i + 1));
    assert.equal((await request(`/api/tasks/${task.id}`)).data.state, 'ready');
    assert.equal(existsSync(marker), false);
    await app.close();
    const reopened = await createApplication({ databasePath, port: 0, intervalMs: 25 });
    try {
      const history = await (await fetch(`${reopened.origin}/api/runs/${run.id}/logs`)).json();
      assert.deepEqual(history, logs);
      assert.equal((await (await fetch(`${reopened.origin}/api/runs/${run.id}`)).json()).state, state);
    } finally { await reopened.close(); }
  });
}

test('explicit Cancel is terminal/idempotent: no late logs, no second terminal', async t => {
  const { request, create, start } = await setup(t, 30);
  const task = await create(); const { data: { run } } = await start(task.id);
  await eventually(async () => (await request(`/api/runs/${run.id}/logs`)).data.length > 1);
  const decisions = await Promise.all(Array.from({ length: 10 }, () => request(`/api/runs/${run.id}/cancel`, 'POST', {})));
  assert.ok(decisions.every(x => x.data.state === 'cancelled'));
  const saved = (await request(`/api/runs/${run.id}/logs`)).data;
  await new Promise(r => setTimeout(r, 220));
  assert.deepEqual((await request(`/api/runs/${run.id}/logs`)).data, saved);
  assert.equal(saved.filter(x => x.message.includes('mock_user_cancel')).length, 1);
  assert.equal((await start(task.id)).status, 201);
});

test('local protection: host, origin, session, Fetch Metadata, JSON and real capability barriers', async t => {
  const { app, request, create, start } = await setup(t);
  assert.equal(app.server.address().address, '127.0.0.1');
  for (const custom of [ { Origin: 'https://attacker.example' }, { Origin: 'null' },
    { Origin: '' }, { 'X-WorkOS-Session': '' }, { 'X-WorkOS-Session': 'wrong' },
    { Host: 'attacker.example' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Content-Type': 'text/plain' } ]) {
    const result = await request('/api/tasks', 'POST', valid, custom);
    assert.ok([403, 415].includes(result.status), JSON.stringify(custom));
  }
  assert.equal((await request('/api/session', 'GET', undefined, { Origin: 'https://attacker.example' })).status, 403);
  const task = await create();
  assert.equal((await request(`/api/tasks/${task.id}/runs`, 'POST', { execution_mode: 'real', scenario: 'success', request_id: randomUUID() })).status, 403);
  for (const path of ['/api/runs/real', '/api/runs/any/accept', '/api/runs/any/delivery', '/api/accepted-deliveries', '/api/verification']) {
    const result = await request(path, 'POST', {});
    assert.equal(result.status, 403, path); assert.equal(result.data.code, 'CAPABILITY_DISABLED');
  }
  const capabilities = (await request('/api/capabilities')).data;
  assert.equal(capabilities.codex_profile.available, false);
  assert.match(capabilities.codex_profile.reason, /G1/);
  const session = (await request('/api/session')).data;
  assert.deepEqual(session.codex_profile, capabilities.codex_profile);
  for (const key of ['real_execution', 'verification_execution', 'accept', 'accepted_delivery']) assert.equal(capabilities[key], false);
  assert.equal((await request('/api/tasks')).data.length, 1);
  assert.equal((await request('/api/runs')).data.length, 0);
  assert.equal((await start(task.id)).status, 201);
});

test('malformed/oversized JSON, unknown API/static paths and log cursors are rejected', async t => {
  const { app, headers, request, create, start } = await setup(t);
  const malformed = await fetch(app.origin + '/api/tasks', { method: 'POST', headers, body: '{broken' });
  assert.equal(malformed.status, 400);
  assert.equal((await request('/api/tasks', 'POST', { ...valid, goal: 'x'.repeat(40000) })).status, 413);
  assert.equal((await request('/api/not-here')).status, 404);
  assert.equal((await fetch(app.origin + '/AGENTS.md')).status, 404);
  const task = await create(); const { data: { run } } = await start(task.id);
  assert.equal((await request(`/api/runs/${run.id}/logs?after=-1`)).status, 400);
  const logs = (await request(`/api/runs/${run.id}/logs`)).data;
  assert.equal((await request(`/api/runs/${run.id}/logs?after=${logs.at(-1).sequence}`)).data.length, 0);
});

test('second service sharing the DB cannot interrupt a live mock; port failure releases mutex', async t => {
  const { app, databasePath, dir, request, create, start } = await setup(t, 1000);
  const task = await create(); const { data: { run } } = await start(task.id);
  await assert.rejects(createApplication({ databasePath, port: 0 }), /DATABASE_IN_USE/);
  assert.equal((await request(`/api/runs/${run.id}`)).data.state, 'running');
  const otherDb = join(dir, 'other.sqlite');
  await assert.rejects(createApplication({ databasePath: otherDb, port: app.server.address().port }), /EADDRINUSE/);
  const other = await createApplication({ databasePath: otherDb, port: 0 }); await other.close();
});

test('product sources retain the no-process-launch and no-credential-access barrier', () => {
  const source = ['mock-executor.ts', 'contracts.ts'].filter(n => n.endsWith('.ts'))
    .map(n => readFileSync(new URL(`../src/${n}`, import.meta.url), 'utf8')).join('\n');
  assert.doesNotMatch(source, /(?:node:)?child_process|worker_threads|\beval\s*\(|new Function\b|import\s*\(/);
  assert.doesNotMatch(source, /\.codex|auth\.json|process\.env\.(?:HOME|USERPROFILE|OPENAI_API_KEY)/);
  const adapter = readFileSync(new URL('../src/real-executor.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(adapter, /auth\.json|OPENAI_API_KEY|dangerously-bypass/);
});

test('project drafts need no verification command and never invent one', async t => {
  const { request } = await setup(t);
  const draft = { ...valid, verification_draft: { command: '', timeout_seconds: 60 } };
  const result = await request('/api/tasks', 'POST', draft);
  assert.equal(result.status, 201);
  assert.deepEqual(result.data.verification_draft, draft.verification_draft);
  for (const command of [null, 42, ' ', '\0', 'a'.repeat(8001)]) {
    assert.throws(() => parseTaskInput({...valid, verification_draft:{command, timeout_seconds:60}}));
  }
});

test('workspace browser rejects foreign requests and relative paths; placement grants no execution', async t => {
  const { request } = await setup(t);
  const picker = '/api/work-directory';
  assert.equal((await request(picker, 'POST', {}, {Origin: 'https://example.invalid'})).status, 403);
  assert.equal((await request(picker, 'POST', {}, {'X-WorkOS-Session': ''})).status, 403);
  assert.equal((await request(picker, 'POST', {path: '../outside'})).status, 400);
  assert.equal((await request('/api/tasks', 'POST', {...valid, workspace_mode:'auto'})).status, 400);
  for (const workspace_mode of ['local','worktree']) {
    const input={goal:'调整间距，完成后根据页面检查',repository_path:valid.repository_path,workspace_mode};
    const {data:task} = await request('/api/tasks', 'POST', input);
    assert.equal(task.goal,input.goal);
    assert.equal('verification_draft' in task,false);
    assert.equal('definition_of_done' in task,false);
    assert.equal((await request('/api/tasks','POST',{...input, verification_draft:valid.verification_draft})).status,400);
    assert.equal((await request('/api/tasks','POST',{...input, definition_of_done:['extra']})).status,400);
    assert.equal(task.workspace_mode, workspace_mode);
    const start = await request('/api/tasks/'+task.id+'/runs', 'POST', {execution_mode:'real',request_id:randomUUID()});
    assert.equal(start.status, 403);
  }
  assert.deepEqual((await request('/api/runs')).data, []);
});

test('project attachments survive saving and exact retries but never appear as file contents in lists', async t => {
  const {request,app}=await setup(t);
  const file={name:'notes.md',mimeType:'text/markdown',base64:Buffer.alloc(65536,97).toString('base64')};
  for(const workspace_mode of ['local','worktree']){
    const data={goal:'用材料整理说明',workspace_mode,repository_path:valid.repository_path,request_id:randomUUID(),materials:[file]};
    const save=body=>request('/api/tasks','POST',body);
    const created=await save(data);
    assert.equal(created.status,201);
    const task=created.data;
    assert.deepEqual(task.material_names,[file.name]);
    assert.deepEqual((await save(data)).data,task);
    assert.equal((await save({...data,materials:[{...file,base64:'Yg=='}]})).status,409);
    assert.equal((await save({...data,materials:[file,file]})).status,400);
    assert.equal((await save({...data,materials:[{...file,name:'../notes.md'}]})).status,400);
    assert.equal(JSON.stringify((await request('/api/tasks')).data).includes(file.base64),false);
    app.store.updateTask(task.id,{goal:'继续',workspace_mode,repository_path:valid.repository_path});
    assert.deepEqual(app.store.projectMaterials(task.id),[file]);
  }
});
