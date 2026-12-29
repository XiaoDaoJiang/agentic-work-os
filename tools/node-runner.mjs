import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, realpathSync, statSync, write, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const windows = process.platform === 'win32';
const held = { resource_state: 'unknown', resource_lock: 'held' };
const outputWait = 2000;
const writeAsync = promisify(write);

function check(valid) {
  if (!valid) throw new Error('Invalid runner request');
}

function fields(value, allowed) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      (!allowed || Object.keys(value).every((key) => allowed.includes(key))),
  );
}

function readRequest(path) {
  check(statSync(path).size <= 65536);
  const request = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(readFileSync(path)));
  fields(request, [
    'start',
    'runtime_id',
    'spawn_nonce',
    'repository_identity',
    'base_revision',
    'helper_revision',
    'receipt_path',
  ]);
  const {
    start,
    runtime_id,
    spawn_nonce,
    repository_identity,
    base_revision,
    helper_revision,
    receipt_path,
  } = request;
  fields(start, ['kind', 'protocol', 'request_id', 'run_id', 'program', 'argv', 'cwd', 'env', 'timeout_ms']);
  const { kind, protocol, request_id, run_id, program, cwd, argv = [], env, timeout_ms } = start;
  const string = (value) => typeof value === 'string' && !value.includes('\0');
  check(
    [runtime_id, spawn_nonce, repository_identity, base_revision, helper_revision].every(
      (value) => string(value) && value.trim(),
    ),
  );
  check(kind === 'start' && protocol === 'local-runner-jsonl-v0');
  check([request_id, run_id].every((id) => string(id) && /^[\w.-]+$/.test(id)));
  check([program, cwd, receipt_path].every((path) => string(path) && isAbsolute(path)));
  check(Array.isArray(argv) && argv.every(string));
  check(Number.isInteger(timeout_ms) && timeout_ms > 0 && timeout_ms <= 0x7fffffff);

  fields(env, ['inheritance_policy', 'inherit_names', 'overrides', 'unset']);
  const { inheritance_policy, inherit_names = [], overrides = {}, unset = [] } = env;
  fields(overrides);
  check(inheritance_policy === 'allowlist' || (inheritance_policy === 'none' && inherit_names.length === 0));
  const key = (name) => (windows ? name.toUpperCase() : name);
  for (const names of [inherit_names, Object.keys(overrides), unset]) {
    check(
      Array.isArray(names) &&
        names.every((name) => string(name) && name && !name.includes('=')) &&
        new Set(names.map(key)).size === names.length,
    );
  }
  check(Object.values(overrides).every(string));
  const environment = Object.create(null);
  for (const name of inherit_names) {
    if (process.env[name] !== undefined) environment[key(name)] = process.env[name];
  }
  for (const [name, value] of Object.entries(overrides)) environment[key(name)] = value;
  for (const name of unset) delete environment[key(name)];
  Object.assign(environment, {
    AGENTIC_RUNTIME_ID: runtime_id,
    AGENTIC_RUN_ID: run_id,
    AGENTIC_SPAWN_NONCE: spawn_nonce,
  });
  return { request, environment, argv };
}

function publish(request, pid) {
  const {
    start: { run_id, cwd },
    runtime_id,
    spawn_nonce,
    repository_identity,
    helper_revision,
    receipt_path,
  } = request;
  const receipt = {
    schema: 'runtime-receipt-v0',
    runtime_instance_id: runtime_id,
    run_id,
    spawn_nonce,
    root_pid: pid,
    process_identity: `spawn:${runtime_id}:${spawn_nonce}:${pid}`,
    started_at: new Date().toISOString(),
    helper_revision,
    containment: { mechanism: windows ? 'job_object' : 'process_group', boundary_id: `diagnostic:${run_id}` },
    workspace: { workspace_id: run_id, repository_identity, canonical_path: realpathSync(cwd) },
  };
  const raw = Buffer.from(JSON.stringify(receipt));
  const sha256 = createHash('sha256').update(raw).digest('hex');
  writeFileSync(
    receipt_path,
    JSON.stringify({
      schema: 'runtime-receipt-store-v0',
      run_id,
      spawn_nonce,
      raw_bytes: [...raw],
      sha256,
    }),
    { flag: 'wx', mode: 0o600, flush: true },
  );
  return { receipt, sha256 };
}

function processGroup(pid) {
  function signal(value) {
    try {
      process.kill(-pid, value);
      return true;
    } catch (error) {
      if (error.code === 'ESRCH') return false;
      throw error;
    }
  }
  return { terminateChildren: () => signal('SIGKILL'), empty: () => !signal(0) };
}

// On POSIX use the nonblocking pipe. Windows stdout.write blocks the event loop, so use the pool there.
async function writeFrame(frame) {
  const bytes = Buffer.from(JSON.stringify(frame) + '\n');
  if (!windows) {
    return new Promise((resolve, reject) => {
      process.stdout.write(bytes, (error) => (error ? reject(error) : resolve()));
    });
  }
  for (let offset = 0; offset < bytes.length;) {
    const { bytesWritten } = await writeAsync(1, bytes, offset, bytes.length - offset);
    if (!bytesWritten) throw new Error('Output closed');
    offset += bytesWritten;
  }
}

let pending = Promise.resolve();
function send(frame) {
  pending = pending.then(() => writeFrame(frame));
  return pending;
}

// A blocked Windows pipe can keep a pending fs.write alive even during process.exit().
function abort() {
  if (windows) process.kill(process.pid, 'SIGKILL');
  process.exit(1);
}

async function finish(frame, safe = false) {
  setTimeout(abort, outputWait);
  try {
    await send(frame);
  } catch {
    abort();
  }
  process.exit(safe ? 0 : 1);
}

let boundary;
function cleanup(confirm = false) {
  try {
    boundary.terminateChildren();
    return !confirm || boundary.empty();
  } catch {
    return false;
  }
}

if (!windows)
  process.stdout.on('error', () => {
    if (boundary) cleanup();
    abort();
  });

async function run() {
  const { request, environment, argv } = readRequest(process.argv[2]);
  const { start } = request;
  if (windows) boundary = (await import('./windows-job.mjs')).createJob();
  const child = spawn(start.program, argv, {
    cwd: start.cwd,
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: !windows,
    windowsHide: true,
  });
  await once(child, 'spawn');
  if (!windows) boundary = processGroup(child.pid);
  const exited = once(child, 'exit');
  const { receipt, sha256 } = publish(request, child.pid);
  let trigger;
  let outputFailure = null;
  let teardownFailed = false;
  let outputBytes = 0;
  let watchdog;
  function stop(reason) {
    if (trigger === 'owner_loss' || (trigger && reason !== 'owner_loss')) return;
    trigger = reason;
    watchdog ??= setTimeout(abort, 5000);
    if (!cleanup()) teardownFailed = true;
  }
  function fail(reason) {
    outputFailure ??= reason;
    stop('owner_loss');
  }
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    const lines = (input + chunk).split('\n');
    input = lines.pop();
    if (input.length > 7) {
      process.stdin.pause();
      return stop('owner_loss');
    }
    for (const line of lines) stop(line === 'cancel' || line === 'cancel\r' ? 'cancel' : 'owner_loss');
  });
  process.stdin.on('end', () => stop('owner_loss'));
  process.stdin.on('error', () => stop('owner_loss'));
  const timeout = setTimeout(() => stop('timeout'), start.timeout_ms);

  async function stream(name) {
    try {
      for await (const chunk of child[name]) {
        for (let i = 0; i < chunk.length; i += 8192) {
          if (outputFailure) return false;
          const bytes = chunk.subarray(i, i + 8192);
          outputBytes += bytes.length;
          if (outputBytes > 8 * 1024 * 1024) {
            fail('output_limit_exceeded');
            return false;
          }
          const timer = setTimeout(() => fail('output_stalled'), outputWait);
          try {
            await send({ kind: 'output', stream: name, bytes: [...bytes] });
          } finally {
            clearTimeout(timer);
          }
        }
      }
      return !outputFailure;
    } catch {
      fail('output_write_failed');
      return false;
    }
  }
  const startup = send({ kind: 'started', receipt, base_revision: request.base_revision });
  const drains = Promise.all([stream('stdout'), stream('stderr')]);
  const startupTimer = setTimeout(() => fail('output_stalled'), outputWait);
  await startup;
  clearTimeout(startupTimer);
  const [exit_code] = await exited;
  clearTimeout(timeout);
  trigger ??= 'natural';
  const drained = await Promise.race([drains, delay(outputWait, null)]);
  if (!drained) fail('output_drain_timeout');
  const [stdout_drained, stderr_drained] = drained ?? [false, false];
  const failures = [];
  if (!stdout_drained || !stderr_drained) failures.push('INCOMPLETE_DRAIN');
  if (teardownFailed) failures.push('TEARDOWN_FAILURE');
  // The OS can report an exited process as a job or group member briefly.
  for (let i = 0; i < 15 && !boundary.empty(); i++) await delay(50);
  if (!boundary.empty()) failures.push('SURVIVOR_OBSERVED');
  const safe = !failures.length && trigger !== 'owner_loss' && !outputFailure;
  clearTimeout(watchdog);
  await finish(
    {
      kind: 'terminal',
      trigger,
      exit_code,
      stdout_drained,
      stderr_drained,
      teardown_requested: trigger !== 'natural',
      ...(safe ? { resource_state: 'safe', resource_lock: 'releasable' } : held),
      output_failure: outputFailure,
      failure_ledger: {
        receipt_fingerprint: sha256,
        failures,
        cleanup_succeeded: safe ? null : cleanup(true),
        latest_safety: null,
      },
    },
    safe,
  );
}

try {
  await run();
} catch {
  if (boundary) send({ kind: 'cleanup', kill_all_succeeded: cleanup(true), ...held });
  await finish({ kind: 'error', error: 'Runner request or execution failed', ...held });
}
