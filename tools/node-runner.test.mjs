import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('./node-runner.mjs', import.meta.url));
const wait = 'setTimeout(() => {}, 10000)';
const missingJob = process.platform === 'win32' && (!isBuiltin('node:ffi') || process.arch !== 'x64');
const boundaryTest = missingJob ? test.skip : test;

async function fixture(
  t,
  script,
  { start, onStarted, crash = false, existingReceipt = false, stalled = false } = {},
) {
  const cwd = mkdtempSync(join(tmpdir(), 'awos 阶段测试 '));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 6 }));
  const input = join(cwd, 'request.json');
  const receipt = join(cwd, 'receipt.json');
  if (existingReceipt) writeFileSync(receipt, 'old');
  writeFileSync(
    input,
    JSON.stringify({
      start: {
        kind: 'start',
        protocol: 'local-runner-jsonl-v0',
        request_id: 'test-run',
        run_id: 'run',
        program: process.execPath,
        argv: ['-e', script],
        cwd,
        timeout_ms: 15000,
        env: {
          inheritance_policy: 'allowlist',
          inherit_names: ['SystemRoot', 'WINDIR', 'FIXTURE'],
          overrides: { TEMP_VALUE: 'drop', AGENTIC_RUN_ID: 'wrong' },
          unset: ['TEMP_VALUE'],
        },
        ...start,
      },
      runtime_id: 'runtime',
      spawn_nonce: 'nonce',
      repository_identity: 'repo',
      helper_revision: 'node-test',
      base_revision: 'base',
      receipt_path: receipt,
    }),
  );
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', runner, input], {
    windowsHide: true,
    timeout: stalled ? 8000 : 25000,
    env: {
      SystemRoot: process.env.SystemRoot,
      WINDIR: process.env.WINDIR,
      FIXTURE: 'keep',
      PRIVATE_FIXTURE: 'drop',
    },
  });
  const closed = once(child, 'close');
  if (crash) {
    const ready = join(cwd, 'ready.json');
    for (let i = 0; i < 200 && !existsSync(ready); i++) await delay(25);
    assert.ok(existsSync(ready));
    const pids = JSON.parse(readFileSync(ready, 'utf8'));
    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        if (error.code === 'ESRCH') return false;
        throw error;
      }
    };
    assert.ok(pids.every(alive));
    child.kill('SIGKILL');
    await closed;
    for (let i = 0; i < 100 && pids.some(alive); i++) await delay(25);
    assert.ok(!pids.some(alive));
    return;
  }
  const frames = [];
  const output = { stdout: [], stderr: [] };
  let size = 0;
  let errors = '';
  child.stderr.on('data', (bytes) => (errors += bytes));
  child.stdin.on('error', () => {});
  if (stalled) {
    const exited = once(child, 'exit');
    await once(child.stdout, 'data');
    child.stdout.pause();
    const status = await exited;
    child.stdout.resume();
    await closed;
    assert.ok(existsSync(receipt));
    assert.equal(errors, '');
    return status;
  }
  for await (const line of createInterface({ input: child.stdout })) {
    const event = JSON.parse(line);
    if (event.kind === 'output') {
      assert.equal(frames.length, 1);
      assert.equal(frames[0].kind, 'started');
      size += event.bytes.length;
      if (size < 65536) output[event.stream].push(...event.bytes);
    } else {
      frames.push(event);
      if (event.kind === 'started') onStarted?.(child);
    }
  }
  const [code, signal] = await closed;
  assert.equal(signal, null);
  assert.equal(errors, '');
  const last = frames.at(-1);
  assert.equal(code, last.resource_state === 'safe' ? 0 : 1);
  assert.equal(last.resource_lock, code === 0 ? 'releasable' : 'held');
  return { frames, last, size, output, receipt: existsSync(receipt) ? readFileSync(receipt, 'utf8') : null };
}

if (process.platform === 'win32' && !missingJob)
  test('losing the job owner also stops a detached grandchild', async (t) => {
    await fixture(
      t,
      `
    const fs = require('node:fs');
    const grandchild = require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(wait)}],{detached:true,stdio:'ignore',windowsHide:true});
    fs.writeFileSync('pids.json',JSON.stringify([process.pid,grandchild.pid]));
    fs.renameSync('pids.json','ready.json');
    ${wait}
  `,
      { crash: true },
    );
  });

if (missingJob)
  test('Windows without Job Object support fails closed before spawning', async (t) => {
    const { last, receipt } = await fixture(t, 'process.exit(0)');
    assert.equal(last.kind, 'error');
    assert.equal(last.resource_state, 'unknown');
    assert.equal(receipt, null);
  });

boundaryTest(
  'v0 receipt precedes output, environment is explicit and a nonzero exit can release resources',
  async (t) => {
    const { frames, last, output, receipt } = await fixture(
      t,
      `
    const e = process.env;
    process.stdout.write(JSON.stringify([e.FIXTURE, e.PRIVATE_FIXTURE, e.TEMP_VALUE, e.AGENTIC_RUN_ID,
      e.AGENTIC_RUNTIME_ID, e.AGENTIC_SPAWN_NONCE]));
    process.stderr.write(Buffer.from([0, 255, 10]));
    process.exitCode = 7;`,
    );
    assert.deepEqual(
      frames.map((frame) => frame.kind),
      ['started', 'terminal'],
    );
    const envelope = JSON.parse(receipt);
    const raw = Buffer.from(envelope.raw_bytes);
    assert.equal(envelope.schema, 'runtime-receipt-store-v0');
    assert.equal(envelope.sha256, createHash('sha256').update(raw).digest('hex'));
    assert.equal(envelope.sha256, last.failure_ledger.receipt_fingerprint);
    assert.deepEqual(JSON.parse(raw), frames[0].receipt);
    assert.deepEqual(frames[0].receipt.containment, {
      mechanism: process.platform === 'win32' ? 'job_object' : 'process_group',
      boundary_id: 'diagnostic:run',
    });
    assert.deepEqual(JSON.parse(Buffer.from(output.stdout)), ['keep', null, null, 'run', 'runtime', 'nonce']);
    assert.deepEqual(output.stderr, [0, 255, 10]);
    assert.equal(last.exit_code, 7);
    assert.equal(last.trigger, 'natural');
    assert.equal(last.resource_state, 'safe');
    assert.ok(last.stdout_drained && last.stderr_drained);
  },
);

for (const [trigger, options] of [
  ['cancel', { onStarted: (child) => child.stdin.write('cancel\ncancel\n') }],
  ['timeout', { start: { timeout_ms: 120 } }],
  ['owner_loss', { onStarted: (child) => child.stdin.end() }],
]) {
  boundaryTest(`${trigger} stops the worker and reports ownership`, async (t) => {
    const { frames, last } = await fixture(t, wait, options);
    assert.equal(last.trigger, trigger);
    assert.equal(last.resource_state, trigger === 'owner_loss' ? 'unknown' : 'safe');
    assert.throws(() => process.kill(frames[0].receipt.root_pid, 0), { code: 'ESRCH' });
  });
}

test('invalid requests and spawn failures cannot publish a receipt', async (t) => {
  for (const start of [
    { program: 'node' },
    { program: join(tmpdir(), 'awos-missing-program.exe') },
    { env: { inheritance_policy: 'all' } },
    { timeout_ms: 0 },
    { unknown: true },
    { argv: ['x'.repeat(65536)] },
  ]) {
    const { last, receipt } = await fixture(t, wait, { start });
    assert.equal(last.kind, 'error');
    assert.equal(last.resource_state, 'unknown');
    assert.equal(receipt, null);
  }
});

test('conflicting receipt stays intact and keeps the lock', async (t) => {
  const { last, receipt } = await fixture(t, wait, { existingReceipt: true });
  assert.equal(receipt, 'old');
  assert.equal(last.resource_state, 'unknown');
});

boundaryTest('a surviving descendant that retains the pipes prevents release', async (t) => {
  const { last } = await fixture(
    t,
    `
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'console.log(123); ${wait}'], {
      detached: process.platform === 'win32', stdio: ['ignore', process.stdout, process.stderr], windowsHide: true
    });
    child.unref();
    setTimeout(() => process.exit(0), 500);`,
  );
  assert.equal(last.resource_state, 'unknown');
  assert.ok(last.failure_ledger.failures.includes('INCOMPLETE_DRAIN'), JSON.stringify(last));
});

boundaryTest('stdout and stderr share the 8 MiB budget', async (t) => {
  const { last, size } = await fixture(
    t,
    `
    process.stdout.write(Buffer.alloc(4 * 1024 * 1024));
    process.stderr.write(Buffer.alloc(4 * 1024 * 1024 + 1));`,
  );
  assert.ok(size <= 8 * 1024 * 1024);
  assert.equal(last.resource_state, 'unknown');
  assert.equal(last.output_failure, 'output_limit_exceeded');
});

boundaryTest('an owner that never resumes reading cannot block shutdown', async (t) => {
  const status = await fixture(t, `process.stdout.write(Buffer.alloc(2000000)); ${wait}`, { stalled: true });
  assert.deepEqual(status, [1, null]);
});
