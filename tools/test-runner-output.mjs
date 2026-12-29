import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { isBuiltin } from 'node:module';
import { test as runTest } from 'node:test';
const test = process.platform === 'win32' && (!isBuiltin('node:ffi') || process.arch !== 'x64') ? runTest.skip : runTest;
import { fileURLToPath } from 'node:url';

const defaultHelper = fileURLToPath(new URL('./node-runner.mjs', import.meta.url));
const helper = resolve(process.argv[2] ?? defaultHelper);
const stdoutSize = 1024 * 1024;
const stderrSize = 256 * 1024;

async function runFixture(t, onStarted) {
  const parent = realpathSync(tmpdir());
  const fixture = mkdtempSync(join(parent, 'workos-runner-output-'));
  t.after(() => {
    const target = realpathSync(fixture);
    assert.equal(dirname(target), parent);
    assert.ok(basename(target).startsWith('workos-runner-output-'));
    rmSync(target, { recursive: true, force: true });
  });
  const worker = join(fixture, 'worker.cjs');
  const go = join(fixture, 'go');
  writeFileSync(worker, [
    "const fs = require('node:fs');",
    'const start = setInterval(() => {',
    '  if (!fs.existsSync(process.argv[2])) return;',
    '  clearInterval(start);',
    '  process.stdout.write(Buffer.alloc(' + stdoutSize + ', 65));',
    '  process.stderr.write(Buffer.alloc(' + stderrSize + ', 66));',
    '  setTimeout(() => {}, 1000);',
    '}, 10);',
  ].join('\n'));
  const id = randomUUID();
  const request = join(fixture, 'request.json');
  const receipt = join(fixture, 'receipt.json');
  writeFileSync(request, JSON.stringify({
    start: {
      kind: 'start', protocol: 'local-runner-jsonl-v0', request_id: id, run_id: id,
      program: process.execPath, argv: [worker, go], cwd: fixture,
      env: { inheritance_policy: 'allowlist', inherit_names: ['SystemRoot', 'WINDIR', 'TEMP', 'TMP'], overrides: {}, unset: [] },
      timeout_ms: 15000,
    },
    runtime_id: randomUUID(), spawn_nonce: randomUUID(), repository_identity: 'output-fixture',
    base_revision: 'a'.repeat(40), helper_revision: 'output-fixture', receipt_path: receipt,
  }));
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', helper, request], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const watchdog = setTimeout(() => child.kill(), 25000);
  const result = { kinds: [], stdout: 0, stderr: 0, terminal: null, stderrFromHelper: '' };
  let pending = '';
  let resumeTimer;
  child.stdin.on('error', () => {});
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { result.stderrFromHelper += chunk; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    pending += chunk;
    for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
      const event = JSON.parse(pending.slice(0, end));
      pending = pending.slice(end + 1);
      if (event.kind === 'started') {
        const pause = milliseconds => {
          child.stdout.pause();
          writeFileSync(go, 'ready');
          resumeTimer = setTimeout(() => child.stdout.resume(), milliseconds);
        };
        onStarted(child, pause);
      }
      if (event.kind === 'output') {
        assert.ok(event.bytes.every(byte => byte === (event.stream === 'stdout' ? 65 : 66)));
        result[event.stream] += event.bytes.length;
      } else {
        result.kinds.push(event.kind);
        if (event.kind === 'terminal') result.terminal = event;
      }
    }
  });
  try {
    const [code, signal] = await once(child, 'close');
    assert.equal(signal, null, 'fixture helper reached its watchdog');
    assert.equal(pending.length, 0, 'runner left an incomplete JSONL frame');
    assert.ok(existsSync(receipt), 'runner did not publish its process receipt');
    return { ...result, code };
  } finally {
    clearTimeout(resumeTimer);
    clearTimeout(watchdog);
    child.stdin.destroy();
  }
}

test('a brief pause in owner reads preserves every byte and the safe terminal', async t => {
  const output = await runFixture(t, (_, pause) => pause(350));
  assert.equal(output.code, 0, JSON.stringify(output));
  assert.deepEqual(output.kinds, ['started', 'terminal']);
  assert.equal(output.stdout, stdoutSize);
  assert.equal(output.stderr, stderrSize);
  assert.equal(output.terminal.trigger, 'natural');
  assert.equal(output.terminal.exit_code, 0);
  assert.equal(output.terminal.resource_state, 'safe');
  assert.equal(output.terminal.resource_lock, 'releasable');
  assert.equal(output.terminal.stdout_drained, true);
  assert.equal(output.terminal.stderr_drained, true);
});

test('a stalled owner keeps the resource lock and reports the output failure', async t => {
  const output = await runFixture(t, (_, pause) => pause(3000));
  assert.equal(output.code, 1, JSON.stringify(output));
  assert.deepEqual(output.kinds, ['started', 'terminal']);
  assert.equal(output.terminal.resource_state, 'unknown');
  assert.equal(output.terminal.resource_lock, 'held');
  assert.equal(output.terminal.output_failure, 'output_stalled');
});

test('an owner closing stdin leaves an unknown terminal and held lock', async t => {
  const output = await runFixture(t, child => child.stdin.end());
  assert.equal(output.code, 1, JSON.stringify(output));
  assert.deepEqual(output.kinds, ['started', 'terminal']);
  assert.equal(output.terminal.trigger, 'owner_loss');
  assert.equal(output.terminal.resource_state, 'unknown');
  assert.equal(output.terminal.resource_lock, 'held');
});
