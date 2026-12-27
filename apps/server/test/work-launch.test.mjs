import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTestService } from '../../../tools/test-service.mjs';

test('local launcher opens a private service in demo mode when supplied evidence is absent', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-launch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  process.env.WORKOS_G1_EVIDENCE = join(dir, 'missing.json');
  process.env.WORKOS_G2_EVIDENCE = join(dir, 'missing.json');
  const app = await startTestService(dir, 0, 'tools/start-work.mjs');
  try {
    assert.equal(new URL(app.origin).hostname, '127.0.0.1');
    const capabilities = await (await fetch(app.origin + '/api/capabilities')).json();
    assert.equal(capabilities.real_execution, false);
    assert.equal(capabilities.accept, false);
    const list = await (await fetch(app.origin + '/api/works')).json();
    assert.deepEqual(list.works, []);
    assert.equal(list.examples.length, 8);
  } finally {
    await app.stop();
  }
});

test('opening again reuses only this checkout and data directory and leaves other listeners alone', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-reopen-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const entry = 'tools/start-work.mjs';
  const home = join(dir, 'home');
  const other = join(dir, 'new-home');
  const tree = join(dir, 'checkout');
  const stub = join(dir, 'observe.mjs');
  mkdirSync(join(tree, 'tools'), { recursive: true });
  copyFileSync(entry, join(tree, entry));
  writeFileSync(
    stub,
    `import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
cp.execFile = () => console.log('OPEN');
cp.spawnSync = () => { console.log('BUILD'); return { status: 1 }; };
syncBuiltinESMExports();`,
  );
  async function open(port, data, cwd = process.cwd()) {
    const child = spawn(process.execPath, ['--import', pathToFileURL(stub).href, entry, '--open'], {
      cwd,
      windowsHide: true,
      timeout: 12000,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, WORKOS_PORT: String(port), WORKOS_DATA_DIR: data },
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => (output += part));
    const [code] = await once(child, 'close');
    return {
      code,
      open: output.includes('OPEN'),
      build: output.includes('BUILD'),
      hint: output.includes('WORKOS_PORT'),
    };
  }
  const legacy = createServer((req, res) => {
    res.end(JSON.stringify({ status: 'ok', execution_mode: 'mock', schema_version: 11 }));
  });
  legacy.listen(0, '127.0.0.1');
  await once(legacy, 'listening');
  const temporaryPort = legacy.address().port;
  let old;
  try {
    old = await open(temporaryPort, other);
  } finally {
    legacy.closeAllConnections();
    await new Promise((done) => legacy.close(done));
  }
  assert.equal((await open(temporaryPort, other, tree)).build, true);
  const helper = 'apps/server/dist/work-instance.js';
  mkdirSync(join(tree, 'apps/server/dist'), { recursive: true });
  copyFileSync(helper, join(tree, helper));
  const app = await startTestService(home, 0, entry);
  try {
    const port = new URL(app.origin).port;
    const same = await open(port, home + '/.');
    const differentHome = await open(port, other);
    const differentTree = await open(port, home, tree);
    assert.deepEqual(same, { code: 0, open: true, build: false, hint: false });
    const blocked = { code: 1, open: false, build: false, hint: true };
    assert.deepEqual(
      { old, differentHome, differentTree },
      { old: blocked, differentHome: blocked, differentTree: blocked },
    );
    const response = await fetch(app.origin + '/api/health');
    assert.equal(response.status, 200);
    const health = await response.json();
    assert.ok(!JSON.stringify(health).includes('workos-reopen-'));
    assert.equal(existsSync(other), false);
    assert.equal(app.child.exitCode, null);
  } finally {
    await app.stop();
  }
});
