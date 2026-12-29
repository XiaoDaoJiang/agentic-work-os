import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../dist/store.js';
import { RealExecutor, assertBaseline, ensureWorkRepository, receiptMatches } from '../dist/real-executor.js';
import { WorkStore } from '../dist/work-store.js';
import { sourceRoot, runnerSupported, executionIdentity, readExecutionProfile, readReviewProfile, sha256File, verificationProgram, g1Cases, g2Cases } from '../dist/execution-profile.js';
import { createApplication } from '../dist/app.js';
import { release } from 'node:os';
const runner = realpathSync(join(sourceRoot,'tools/node-runner.mjs'));
const profileTest = runnerSupported ? test : test.skip;
test('a host without a qualified runner cannot activate a real profile', {skip:runnerSupported}, () => {
    assert.equal(readExecutionProfile('missing-gate.json'), null);
});
function fixture(t) { const directory = mkdtempSync(join(tmpdir(), 'workos-g1-unit-')); const source = join(directory, 'source'); mkdirSync(source); const git = args => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8', windowsHide: true }).trim(); git(['init']); writeFileSync(join(source, 'a.txt'), 'baseline'); git(['add', '.']); git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture']); const store = new Store(join(directory, 'state.sqlite')); t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); }); const task = store.createTask({ goal: 'no process should start', definition_of_done: ['fixture'], repository_path: source, verification_draft: { command: 'DO_NOT_RUN', timeout_seconds: 60 } }); const profile = { executable: process.execPath, helper: process.execPath, model: 'gpt-6.1-sol', codex_version: 'fixture', evidence_path: '' }; return { directory, source, store, task, profile, git }; }
test('forward migration preserves v1 mock snapshots, logs and immutable guards', t => {
    const dir = mkdtempSync(join(tmpdir(), 'workos-v1-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'state.sqlite');
    const old = new DatabaseSync(file);
    old.exec(readFileSync(new URL('./fixtures/schema-v1.sql', import.meta.url), 'utf8'));
    old.exec('PRAGMA user_version=1');
    old.prepare('INSERT INTO schema_migrations VALUES(1,?,?)').run('task_mock_run_v1', 'fixture');
    old.prepare("INSERT INTO tasks VALUES('task',1,'mock','ready','{}','a','a')").run();
    const snapshot = JSON.stringify({ execution_mode: 'mock', task: { goal: 'old fixture' } });
    old.prepare("INSERT INTO runs VALUES('run','task','old-request','success','mock','succeeded','complete',?,'a','b','mock_success')").run(snapshot);
    old.prepare("INSERT INTO run_logs VALUES('run',1,'mock','a','[mock] old history')").run();
    const originalRun = {...old.prepare('SELECT * FROM runs').get()};
    const originalTask = {...old.prepare('SELECT * FROM tasks').get()};
    old.close();
    const store = new Store(file);
    try {
        assert.equal(store.schemaVersion(), 12);
        assert.deepEqual({...store.db.prepare('SELECT * FROM runs').get()},originalRun);
        assert.deepEqual({...store.db.prepare('SELECT * FROM tasks').get()},originalTask);
        assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(),[]);
        assert.equal(store.db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
        assert.equal(store.getRun('run').input_snapshot.task.goal, 'old fixture');
        assert.equal(store.getLogs('run')[0].message, '[mock] old history');
        assert.throws(() => store.db.exec("UPDATE runs SET input_snapshot='{}' WHERE id='run'"), /immutable/);
        assert.throws(() => store.db.exec("DELETE FROM run_logs"), /append-only/);
    }
    finally {
        store.close();
    }
});
test('Git target is independent of inherited GIT_DIR and GIT_WORK_TREE', t => {
    const { source, git } = fixture(t);
    const expected = git(['rev-parse', 'HEAD']);
    const before = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE };
    process.env.GIT_DIR = 'Z:/wrong/git';
    process.env.GIT_WORK_TREE = 'Z:/wrong/work';
    try {
        assert.equal(assertBaseline(source).head, expected);
    }
    finally {
        for (const [name, value] of Object.entries(before)) {
            if (value === undefined)
                delete process.env[name];
            else
                process.env[name] = value;
        }
    }
});
test('closing while repository marker is pending prevents late spawn', async (t) => {
    const { directory, store, task, profile } = fixture(t);
    const executor = new RealExecutor(store, join(directory, 'runs'), profile);
    const pending = executor.start(task.id, 'closing-request');
    const rejection = assert.rejects(pending, error => error.code === 'CLOSING');
    await executor.close();
    await rejection;
    assert.equal(store.listRuns().length, 0);
    assert.equal(store.resourceLock(), null);
});
test('Task edited during asynchronous preflight cannot mix old repository and new goal', async (t) => {
    const { directory, store, task, profile } = fixture(t);
    const executor = new RealExecutor(store, join(directory, 'runs'), profile);
    const pending = executor.start(task.id, 'editing-request');
    const rejection = assert.rejects(pending, error => error.code === 'TASK_CHANGED');
    store.updateTask(task.id, { goal: 'edited', definition_of_done: ['edited'], repository_path: task.repository_path, verification_draft: task.verification_draft });
    await rejection;
    await executor.close();
    assert.equal(store.listRuns().length, 0);
});
profileTest('G1 default denies absent, incomplete, stale and tampered evidence', t => {
    const { directory } = fixture(t);
    assert.equal(readExecutionProfile(), null);
    const file = join(directory, 'evidence.json');
    const sources = executionIdentity();
    const manifest = { verification_program:verificationProgram(), verification_program_sha256:sha256File(verificationProgram()), schema: 'fmvp-g1-v1', activation: 'passed', profile: 'node-process-codex-app-server', platform: 'win32/x64', node: process.version, node_executable: realpathSync(process.execPath), node_executable_sha256: sha256File(process.execPath), os_release: release(), model: 'gpt-6.1-sol', code_sha: 'a'.repeat(40), sources, executable: process.execPath, helper: runner, executable_sha256: sha256File(process.execPath), helper_sha256: sha256File(runner), codex_version: 'fixture', cases: Object.fromEntries(g1Cases.map(name => [name, 'passed'])) };
    writeFileSync(file, JSON.stringify(manifest));
    assert.ok(readExecutionProfile(file));
    for (const patch of [{ profile: 'windows-processkit-codex-app-server' }, { activation: 'diagnostic' }, { node: 'v0' }, { sources: {} }, { helper_sha256: 'wrong' }, { cases: {} }]) {
        writeFileSync(file, JSON.stringify({ ...manifest, ...patch }));
        assert.equal(readExecutionProfile(file), null);
    }
});
function localEvidence(t) {
    const { directory } = fixture(t);
    const g1File = join(directory, 'node-g1.json'), g2File = join(directory, 'node-g2.json');
    const nodeIdentity = { node_executable: realpathSync(process.execPath), node_executable_sha256: sha256File(process.execPath) };
    const g1 = { verification_program: verificationProgram(), verification_program_sha256: sha256File(verificationProgram()), schema: 'fmvp-g1-v1', activation: 'passed', profile: 'node-process-codex-app-server', platform: 'win32/x64', node: process.version, ...nodeIdentity, os_release: release(), model: 'gpt-6.1-sol', code_sha: 'a'.repeat(40), sources: executionIdentity(), executable: process.execPath, helper: runner, executable_sha256: sha256File(process.execPath), helper_sha256: sha256File(runner), codex_version: 'fixture', cases: Object.fromEntries(g1Cases.map(name => [name, 'passed'])) };
    writeFileSync(g1File, JSON.stringify(g1));
    const profile = readExecutionProfile(g1File);
    assert.ok(profile);
    const g2 = { schema: 'fmvp-g2-v1', activation: 'passed', source_identity: profile.source_identity, executable_sha256: g1.executable_sha256, helper_sha256: g1.helper_sha256, node: process.version, ...nodeIdentity, os_release: release(), platform: 'win32/x64', verification_program_sha256: g1.verification_program_sha256, model: g1.model, cases: Object.fromEntries(g2Cases.map(name => [name, 'passed'])) };
    writeFileSync(g2File, JSON.stringify(g2));
    return { directory, g1File, g2File, g1, g2, profile };
}
for (const gate of ['G1', 'G2']) profileTest(`${gate} binds activation to the current Node executable path and bytes`, t => {
    const { g1File, g2File, g1, g2, profile } = localEvidence(t);
    const read = () => gate === 'G1' ? readExecutionProfile(g1File) : readReviewProfile(profile, g2File);
    assert.ok(read());
    for (const patch of [{ node_executable_sha256: '0'.repeat(64) }, { node_executable: process.execPath + '.other' }, { node_executable: undefined, node_executable_sha256: undefined }]) {
        writeFileSync(gate === 'G1' ? g1File : g2File, JSON.stringify({ ...(gate === 'G1' ? g1 : g2), ...patch }));
        assert.equal(read(), null);
    }
});

profileTest('each capability read verifies the agent once and notices later changes without a restart', async t => {
    const { default: fs } = await import('node:fs');
    const { syncBuiltinESMExports } = await import('node:module');
    const { directory, g1File, g2File, g1, g2 } = localEvidence(t);
    const agent = join(directory, 'local-agent');
    writeFileSync(agent, 'fixture');
    const digest = sha256File(agent);
    writeFileSync(g1File, JSON.stringify({ ...g1, executable: agent, executable_sha256: digest }));
    const review = { ...g2, executable_sha256: digest };
    writeFileSync(g2File, JSON.stringify(review));
    const app = await createApplication({ databasePath: join(directory, 'app.sqlite'), port: 0, g1EvidencePath: g1File, g2EvidencePath: g2File });
    const read = fs.readFileSync;
    let reads = 0;
    fs.readFileSync = (file, ...args) => {
        if (file === agent) reads++;
        return read(file, ...args);
    };
    syncBuiltinESMExports();
    async function capabilities() {
        reads = 0;
        const value = await (await fetch(app.origin + '/api/capabilities')).json();
        assert.equal(reads, 1);
        return [value.real_execution, value.accept, value.accepted_delivery];
    }
    try {
        assert.deepEqual(await capabilities(), [true, true, true]);
        writeFileSync(g2File, JSON.stringify({ ...review, executable_sha256: g2.executable_sha256 }));
        assert.deepEqual(await capabilities(), [true, false, false]);
        writeFileSync(g2File, JSON.stringify(review));
        writeFileSync(agent, 'changed');
        assert.deepEqual(await capabilities(), [false, false, false]);
        writeFileSync(agent, 'fixture');
        assert.deepEqual(await capabilities(), [true, true, true]);
    } finally {
        fs.readFileSync = read;
        syncBuiltinESMExports();
        await app.close();
    }
});

profileTest('installed AI runtime drift invalidates activation without changing the lockfile', async t => {
    const { default: fs } = await import('node:fs');
    const { syncBuiltinESMExports } = await import('node:module');
    const { fileURLToPath } = await import('node:url');
    const { relative } = await import('node:path');
    const { sourceRoot } = await import('../dist/execution-profile.js');
    const { directory } = fixture(t);
    const dependency = fileURLToPath(import.meta.resolve('ai-sdk-provider-codex-cli'));
    const key = relative(sourceRoot, dependency).replaceAll('\\', '/');
    const sources = executionIdentity();
    assert.equal(sources[key], sha256File(dependency));
    assert.ok(sources['package-lock.json']);
    assert.ok(sources['apps/server/package.json']);
    const file = join(directory, 'dependency-evidence.json');
    const manifest = { verification_program:verificationProgram(), verification_program_sha256:sha256File(verificationProgram()), schema: 'fmvp-g1-v1', activation: 'passed', profile: 'node-process-codex-app-server', platform: 'win32/x64', node: process.version, node_executable: realpathSync(process.execPath), node_executable_sha256: sha256File(process.execPath), os_release: release(), model: 'gpt-6.1-sol', code_sha: 'a'.repeat(40), sources, executable: process.execPath, helper: runner, executable_sha256: sha256File(process.execPath), helper_sha256: sha256File(runner), codex_version: 'fixture', cases: Object.fromEntries(g1Cases.map(name => [name, 'passed'])) };
    writeFileSync(file, JSON.stringify(manifest));
    assert.ok(readExecutionProfile(file));
    const read = fs.readFileSync;
    fs.readFileSync = (file, ...args) => {
        const value = read(file, ...args);
        return String(file).replaceAll('\\', '/') === dependency.replaceAll('\\', '/') ? Buffer.concat([Buffer.from(value), Buffer.from('\n// changed installed runtime\n')]) : value;
    };
    syncBuiltinESMExports();
    try { assert.equal(readExecutionProfile(file), null); }
    finally { fs.readFileSync = read; syncBuiltinESMExports(); }
    assert.ok(readExecutionProfile(file));
});

profileTest('application revalidates activation evidence before each actual start', async (t) => {
    const { directory, source } = fixture(t);
    const evidence = join(directory, 'g1.json');
    const sources = executionIdentity();
    const manifest = { verification_program:verificationProgram(), verification_program_sha256:sha256File(verificationProgram()), schema: 'fmvp-g1-v1', activation: 'passed', profile: 'node-process-codex-app-server', platform: 'win32/x64', node: process.version, node_executable: realpathSync(process.execPath), node_executable_sha256: sha256File(process.execPath), os_release: release(), model: 'gpt-6.1-sol', code_sha: 'a'.repeat(40), sources, executable: process.execPath, helper: runner, executable_sha256: sha256File(process.execPath), helper_sha256: sha256File(runner), codex_version: 'fixture', cases: Object.fromEntries(g1Cases.map(name => [name, 'passed'])) };
    writeFileSync(evidence, JSON.stringify(manifest));
    const app = await createApplication({ databasePath: join(directory, 'app.sqlite'), port: 0, g1EvidencePath: evidence });
    try {
        const session = await (await fetch(app.origin + '/api/session')).json();
        assert.equal(session.real_execution, true);
        const task = app.store.createTask({ goal: 'not executed', definition_of_done: ['fixture'], repository_path: source, verification_draft: { command: 'DO_NOT_RUN', timeout_seconds: 60 } });
        writeFileSync(evidence, JSON.stringify({ ...manifest, sources: {} }));
        const response = await fetch(`${app.origin}/api/tasks/${task.id}/runs`, { method: 'POST', headers: { Origin: app.origin, 'Content-Type': 'application/json', 'X-WorkOS-Session': session.session_token }, body: JSON.stringify({ execution_mode: 'real', request_id: 'must-not-spawn' }) });
        assert.equal(response.status, 403);
        assert.equal(app.store.listRuns().length, 0);
    }
    finally {
        await app.close();
    }
});

// Git can leave descendants when its synchronous timeout kills only the command root.
test('Git preparation timeout retains durable lock and blocks new execution', async t => {
    const { default: childProcess } = await import('node:child_process');
    const { syncBuiltinESMExports } = await import('node:module');
    const { directory, store, task, profile } = fixture(t);
    const execute = childProcess.execFileSync;
    childProcess.execFileSync = (program, args, options) => {
        if (program === 'git' && args.includes('clone')) throw Object.assign(new Error('fixture Git timeout'), { code: 'ETIMEDOUT', signal: 'SIGTERM' });
        return execute(program, args, options);
    };
    syncBuiltinESMExports();
    const executor = new RealExecutor(store, join(directory, 'runs'), profile);
    try {
        const result = await executor.start(task.id, 'git-timeout-request');
        assert.equal(result.run.state, 'interrupted');
        assert.equal(result.run.terminal_reason, 'preparation_resources_unknown');
        assert.equal(store.resourceLock().run_id, result.run.id);
        assert.throws(() => store.startRun(task.id, { execution_mode: 'mock', scenario: 'success', request_id: 'blocked-by-git-timeout' }), /资源/);
    } finally {
        childProcess.execFileSync = execute;
        syncBuiltinESMExports();
        await executor.close();
    }
});

test('preflight owner is durable before the first Git command and survives restart', async t => {
    const { default: childProcess } = await import('node:child_process');
    const { syncBuiltinESMExports } = await import('node:module');
    const { directory, store, task, profile } = fixture(t);
    const execute = childProcess.execFileSync;
    childProcess.execFileSync = (program, args, options) => {
        if (program === 'git') {
            assert.equal(store.resourceLock().request_id, 'preflight-timeout-request');
            throw Object.assign(new Error('fixture preflight timeout'), { code: 'ETIMEDOUT', signal: 'SIGTERM' });
        }
        return execute(program, args, options);
    };
    syncBuiltinESMExports();
    const executor = new RealExecutor(store, join(directory, 'runs'), profile);
    try {
        await assert.rejects(executor.start(task.id, 'preflight-timeout-request'), error => error.code === 'RESOURCE_HELD');
        assert.equal(store.listRuns().length, 0);
        assert.equal(store.resourceLock().task_id, task.id);
        assert.equal(store.resourceLock().run_id, null);
        const reopened = new Store(join(directory, 'state.sqlite'));
        try {
            reopened.recoverInterrupted();
            assert.equal(reopened.resourceLock().request_id, 'preflight-timeout-request');
            assert.throws(() => reopened.startRun(task.id, { execution_mode: 'mock', scenario: 'success', request_id: 'blocked-after-preflight' }), /资源/);
        } finally { reopened.close(); }
    } finally {
        childProcess.execFileSync = execute;
        syncBuiltinESMExports();
        await executor.close();
    }
});

for (const [step, failure] of [
    ['init', { code: 'ETIMEDOUT', signal: 'SIGTERM' }],
    ['commit', { signal: 'SIGKILL', status: null }],
    ['ls-tree', {}],
    ['status', { status: 128, signal: null }],
    ['rev-parse', { code: 'ETIMEDOUT', status: 128, signal: null }],
]) {
    test(`unconfirmed Git preparation at ${step} blocks another task after restart`, async t => {
        const { default: childProcess } = await import('node:child_process');
        const { syncBuiltinESMExports } = await import('node:module');
        const { directory, store, task, profile } = fixture(t);
        const ordinary = ['init', 'commit', 'ls-tree'].includes(step);
        const id = ordinary
            ? new WorkStore(store).create('prepare-work', { mode: 'codex', instruction: 'fixture' }, '{}').task_id
            : task.id;
        if (step === 'ls-tree') ensureWorkRepository(directory);
        const executor = new RealExecutor(store, join(directory, 'runs'), profile);
        const execute = childProcess.execFileSync;
        let observed;
        childProcess.execFileSync = (program, args, options) => {
            if (program === 'git' && args.includes(step)) {
                observed = store.resourceLock()?.request_id;
                throw Object.assign(new Error('synthetic Git failure'), failure);
            }
            return execute(program, args, options);
        };
        syncBuiltinESMExports();
        try {
            await assert.rejects(executor.start(id, 'start-request'), { code: 'RESOURCE_HELD' });
            assert.equal(observed, 'start-request');
            assert.equal(store.listRuns().length, 0);
            const reopened = new Store(join(directory, 'state.sqlite'));
            try {
                reopened.recoverInterrupted();
                assert.equal(reopened.resourceLock()?.request_id, 'start-request');
                assert.throws(() => reopened.startRun(task.id, { execution_mode: 'mock', scenario: 'success', request_id: 'blocked-after-error' }), { code: 'RESOURCE_HELD' });
            } finally { reopened.close(); }
        } finally {
            childProcess.execFileSync = execute;
            syncBuiltinESMExports();
            await executor.close();
        }
    });
}

for (const initialized of [false, true]) {
    test(`a project ${initialized ? 'without a first commit' : 'outside a repository'} does not lock later work`, async t => {
        const { directory, store, task, profile } = fixture(t);
        const path = join(directory, 'empty');
        mkdirSync(path);
        if (initialized) execFileSync('git', ['init', '--quiet', '--template=', path]);
        const invalid = store.createTask({
            goal: 'fixture', definition_of_done: ['fixture'], repository_path: path,
            verification_draft: { command: 'DO_NOT_RUN', timeout_seconds: 10 },
        });
        const executor = new RealExecutor(store, join(directory, 'runs'), profile);
        try {
            await assert.rejects(executor.start(invalid.id, 'invalid-root'), {
                code: initialized ? 'REPOSITORY_HEAD_REQUIRED' : 'REPOSITORY_ROOT_REQUIRED',
            });
            assert.equal(store.listRuns().length, 0);
            assert.equal(store.resourceLock(), null);
            assert.equal(store.startRun(task.id, { execution_mode: 'mock', scenario: 'success', request_id: 'retry-elsewhere' }).run.state, 'running');
        } finally { await executor.close(); }
    });
}

test('post-Agent Git observation failure cannot release a safe Agent boundary lock', async t => {
    const { default: childProcess } = await import('node:child_process');
    const { syncBuiltinESMExports } = await import('node:module');
    const { EventEmitter } = await import('node:events');
    const { PassThrough } = await import('node:stream');
    const { createHash } = await import('node:crypto');
    const { directory, store, task, profile } = fixture(t);
    const spawn = childProcess.spawn;
    const execute = childProcess.execFileSync;
    const helper = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 12345, kill() {} });
    let helperClosed = false;
    helper.once('close', () => { helperClosed = true; });
    childProcess.spawn = () => helper;
    syncBuiltinESMExports();
    const executor = new RealExecutor(store, join(directory, 'runs'), { ...profile, helper_revision: 'fixture-helper' });
    try {
        const { run } = await executor.start(task.id, 'post-agent-git-timeout');
        const execution = run.input_snapshot.execution;
        const raw = Buffer.from(JSON.stringify({ schema: 'runtime-receipt-v0', root_pid: 23456, process_identity: 'fixture-identity', started_at: 'fixture', run_id: run.id, runtime_instance_id: execution.runtime_id, spawn_nonce: execution.spawn_nonce, helper_revision: execution.helper_revision, containment: { mechanism: process.platform === 'win32' ? 'job_object' : 'process_group', boundary_id: `diagnostic:${run.id}` }, workspace: { canonical_path: execution.workspace_path, repository_identity: execution.repository_identity, workspace_id: run.id } }));
        writeFileSync(execution.receipt_path, JSON.stringify({schema:'runtime-receipt-store-v0',run_id:run.id,spawn_nonce:execution.spawn_nonce,raw_bytes:[...raw],sha256:createHash('sha256').update(raw).digest('hex')}));
        assert.equal(receiptMatches(run),true);
        const validEnvelope = readFileSync(execution.receipt_path,'utf8');
        writeFileSync(execution.receipt_path,JSON.stringify({...JSON.parse(validEnvelope),raw_bytes:raw.toString('utf8')}));
        assert.equal(receiptMatches(run),false);
        writeFileSync(execution.receipt_path,validEnvelope);
        assert.equal(receiptMatches(run),true);
        helper.stdout.write(JSON.stringify({kind:'started'})+'\n');
        helper.stdout.write(JSON.stringify({kind:'terminal',trigger:'natural',exit_code:0,resource_state:'safe',resource_lock:'releasable',stdout_drained:true,stderr_drained:true})+'\n');
        childProcess.execFileSync = () => { throw Object.assign(new Error('fixture post-Agent Git timeout'), {code:'ETIMEDOUT',signal:'SIGTERM'}); };
        syncBuiltinESMExports();
        helper.emit('close',0);
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(store.getRun(run.id).state,'interrupted');
        assert.equal(store.resourceLock().run_id,run.id);
        assert.equal(store.getExecutionFacts(run.id).resource_state,'unknown');
        assert.equal(store.getExecutionFacts(run.id).receipt_matches,true);
    } finally {
        childProcess.spawn = spawn;
        childProcess.execFileSync = execute;
        syncBuiltinESMExports();
        if (!helperClosed) helper.emit('close', null);
        await executor.close();
    }
});

test('v2 held Run owner migrates intact to the preparation-aware v3 lock', t => {
    const { directory, store, task } = fixture(t);
    const execution = {profile_id:'fixture',model:'fixture',base_revision:'a'.repeat(40),repository_identity:'fixture',source_path:task.repository_path,workspace_path:join(directory,'workspace'),receipt_path:join(directory,'receipt.json'),runtime_id:'runtime',spawn_nonce:'nonce',timeout_ms:1000};
    const {run} = store.startRealRun(task.id,'v2-held-request',execution);
    store.db.exec('DROP TABLE resource_lock; CREATE TABLE resource_lock(singleton INTEGER PRIMARY KEY CHECK(singleton=1),run_id TEXT NOT NULL UNIQUE REFERENCES runs(id),facts_json TEXT NOT NULL CHECK(json_valid(facts_json))) STRICT;');
    store.db.prepare('INSERT INTO resource_lock VALUES(1,?,?)').run(run.id,JSON.stringify({resource_state:'unknown',resource_lock:'held',reason:'v2'}));
    store.db.exec('DROP TABLE project_materials; DROP TABLE work_practice_feedback; DROP TABLE work_practices; DROP TABLE work_references; DROP TABLE work_organization; DROP TABLE work_requests; DROP TABLE review_decisions; DROP TABLE artifacts; DROP TABLE events; DROP TRIGGER review_transition; DROP TRIGGER completed_decision; DROP TRIGGER sealed_execution_facts_insert; DROP TRIGGER sealed_run_logs_insert; DROP TABLE stage_observations; DROP TABLE captured_versions; DROP TABLE verification_results; DROP TABLE stage_output; DROP TRIGGER immutable_execution_facts_update; DROP TRIGGER immutable_execution_facts_delete; DELETE FROM schema_migrations WHERE version>=3; PRAGMA user_version=2;');
    store.close();
    const reopened = new Store(join(directory,'state.sqlite'));
    try {
        assert.equal(reopened.schemaVersion(),12);
        assert.equal(reopened.resourceLock().run_id,run.id);
        assert.equal(reopened.resourceLock().request_id,null);
        assert.throws(()=>reopened.reservePreparation(task.id,'blocked-by-v2-lock'),/资源/);
    } finally {reopened.close();}
});


test('Agent budget is finite and frozen independently of Verification and later Task edits', async t => {
    const { directory, store, task, profile } = fixture(t);
    const executor = new RealExecutor(store, join(directory, 'runs'), profile);
    let launched;
    executor.launch = run => { launched = run; };
    try {
        const { run } = await executor.start(task.id, 'agent-budget-request', { verify: true, expected_task_revision: task.revision });
        assert.equal(launched.id, run.id);
        assert.equal(run.input_snapshot.execution.timeout_ms, 600000);
        assert.equal(run.input_snapshot.execution.profile_id, 'node-process-codex-app-server');
        assert.equal(run.input_snapshot.execution.driver_program, process.execPath);
        assert.equal(run.input_snapshot.execution.executable, profile.executable);
        assert.match(run.input_snapshot.execution.argv[0].replaceAll('\\', '/'), /\/codex-app-server-driver\.js$/);
        const input = JSON.parse(run.input_snapshot.execution.argv[1]);
        assert.equal(input.executable, profile.executable);
        assert.equal(input.cwd, run.input_snapshot.execution.workspace_path);
        assert.match(input.prompt, /no process should start/);
        assert.equal(run.input_snapshot.verification.verification_invocation_v0.timeout_ms, 60000);
        store.updateTask(task.id, { goal: 'next attempt', definition_of_done: task.definition_of_done, repository_path: task.repository_path, verification_draft: { command: 'NEXT_NOT_RUN', timeout_seconds: 1 } });
        const frozen = store.getRun(run.id).input_snapshot;
        assert.equal(frozen.execution.timeout_ms, 600000);
        assert.equal(frozen.verification.verification_invocation_v0.timeout_ms, 60000);
    } finally { await executor.close(); }
});

for (const location of ['local', 'worktree']) {
    test('workspace choice: ' + location + ' uses the selected location and preserves user edits', async t => {
        const { directory, source, store, profile, git } = fixture(t);
        const local = location === 'local';
        const origin = local ? join(directory, '普通 目录') : source;
        if (local) mkdirSync(origin);
        writeFileSync(join(origin, 'manual.txt'), 'user edit');
        const input = { goal: 'test placement', repository_path: origin, workspace_mode: location };
        const task = store.createTask(input);
        const executor = new RealExecutor(store, join(directory, 'runs'), profile, directory);
        let cwd;
        executor.executeBoundary = async (run) => {
            cwd = run.input_snapshot.execution.workspace_path;
            writeFileSync(join(cwd, 'result.txt'), 'new');
            return {safe:true,terminal:{exit_code:0}};
        };
        const {run} = await executor.start(task.id, 'workspace-request');
        await executor.close();
        assert.equal(run.input_snapshot.task.workspace_mode, location);
        assert.equal(store.getRun(run.id).state, 'succeeded');
        assert.equal(cwd === realpathSync(origin), local);
        assert.equal(readFileSync(join(origin,'manual.txt'),'utf8'),'user edit');
        assert.equal(readFileSync(join(cwd,'result.txt'),'utf8'),'new');
        if (!local) {
            assert.match(git(['worktree','list','--porcelain']),/detached/);
            assert.throws(() => readFileSync(join(origin, 'result.txt')));
        }
        assert.equal(store.resourceLock(), null);
    });
}

test('workspace choice: non-Git Worktree never falls back to Local, Local refuses delivery verification', async t => {
    const {directory, store, profile} = fixture(t);
    const empty = join(directory, 'plain');
    mkdirSync(empty);
    const executor = new RealExecutor(store, join(directory,'runs'), profile, directory);
    try {
        for (const workspace_mode of ['worktree','local']) {
            const task = store.createTask({goal:'fixture',repository_path:empty,workspace_mode});
            const check = workspace_mode === 'local';
            await assert.rejects(executor.start(task.id,'guard-'+workspace_mode,check ? {verify:true,expected_task_revision:1} : {verify:false}),
                error=>error.code === (check ? 'INVALID_INPUT' : 'REPOSITORY_ROOT_REQUIRED'));
            assert.equal(store.resourceLock(),null);
            assert.equal(store.listRuns(task.id).length,0);
        }
    } finally { await executor.close(); }
});
