import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { liveCases, offlineEnvironment } from './test-levels.mjs';
import { startTestService } from './test-service.mjs';

function invoke(args) {
  return spawnSync(process.execPath, args, {
    env: {
      ...offlineEnvironment(),
      PW_DISABLE_TS_ESM: '1',
      WORKOS_G1_EVIDENCE: 'missing-synthetic-g1.json',
      WORKOS_G2_EVIDENCE: 'missing-synthetic-g2.json',
      WORKOS_TEST_LOCAL_CODEX: '1',
      WORKOS_E2E_CASE: 'mixed',
    },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000,
  });
}

function discover(...args) {
  const result = invoke(['tools/test-e2e.mjs', ...args, '--list']);
  assert.equal(result.status, 0, result.error?.message ?? result.stderr + result.stdout);
  return result.stdout;
}

test('default Playwright discovery excludes live files even with all live switches inherited', () => {
  const report = JSON.parse(discover('--reporter=json'));
  const files = report.suites.map((suite) => suite.file).sort();
  const direct = invoke(['node_modules/@playwright/test/cli.js', 'test', '--list', '--reporter=json']);
  assert.equal(direct.status, 0, direct.stderr);
  assert.deepEqual(
    JSON.parse(direct.stdout)
      .suites.map((s) => s.file)
      .sort(),
    files,
  );
  const inventory = JSON.parse(discover('--config', 'tests/e2e', '--reporter=json'));
  const live = new Set(Object.values(liveCases).map((item) => item.file));
  const expected = inventory.suites.filter((suite) => !live.has(suite.file)).map((suite) => suite.file);
  assert.deepEqual(files, expected.sort());
  assert.equal(inventory.stats.skipped - report.stats.skipped, Object.keys(liveCases).length);
  assert.equal(
    new Set(Object.values(liveCases).map(({ file, grep }) => file + grep)).size,
    Object.keys(liveCases).length,
  );
  assert.ok(files.includes('studio-placement.spec.mjs'));
});

test('each paid selector resolves to one actual Playwright test without executing it', () => {
  for (const key of Object.keys(liveCases)) {
    assert.ok(discover('--live', key).includes(key));
  }
});

test('an empty preview argument cannot trigger a live run', () => {
  const result = invoke(['tools/test-e2e.mjs', '--live', 'attachment', '']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /指定一个已登记的真实场景/);
});

test('a service started by Playwright cannot inherit conflicting color flags', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'awos-e2e-env-'));
  const entry = join(root, 'probe.mjs');
  writeFileSync(
    entry,
    [
      "if (process.env.NO_COLOR !== '1' || process.env.FORCE_COLOR !== undefined) process.exit(2);",
      "console.log(JSON.stringify({ event: 'listening', origin: 'fixture-ready' }));",
      'setInterval(() => {}, 1000);',
    ].join('\n'),
  );
  const { NO_COLOR, FORCE_COLOR } = process.env;
  t.after(() => {
    for (const [name, value] of Object.entries({ NO_COLOR, FORCE_COLOR })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  process.env.NO_COLOR = '1';
  process.env.FORCE_COLOR = '1';
  const service = await startTestService(root, 0, entry);
  try {
    assert.equal(service.origin, 'fixture-ready');
    assert.equal(process.env.FORCE_COLOR, '1');
  } finally {
    await service.stop();
  }
});
