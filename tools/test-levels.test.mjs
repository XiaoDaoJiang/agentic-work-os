import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { liveCases, liveEnvironment, runLevel, serverTests } from './test-levels.mjs';

const env = {
  PATH: 'fixture',
  WORKOS_G1_EVIDENCE: 'g1',
  WORKOS_G2_EVIDENCE: 'g2',
  WORKOS_TEST_LOCAL_CODEX: '1',
  workos_test_local_codex: '1',
  WORKOS_E2E_CASE: 'mixed',
  workos_e2e_case: 'revision',
};

test('server files have one level and new tests cannot disappear', () => {
  const files = readdirSync('apps/server/test');
  const groups = serverTests(files);
  assert.deepEqual(
    Object.values(groups).flat().sort(),
    files
      .filter((file) => file.endsWith('.test.mjs'))
      .map((file) => 'apps/server/test/' + file)
      .sort(),
  );
  assert.ok(groups.T0.includes('apps/server/test/work-domain.test.mjs'));
  assert.ok(groups.T1.includes('apps/server/test/api.test.mjs'));
  assert.ok(groups.T2.includes('apps/server/test/work-examples.test.mjs'));
  assert.ok(groups.T3.includes('apps/server/test/work-output.test.mjs'));
  assert.throws(() => serverTests([...files, 'new.test.mjs']), /new\.test\.mjs/);
});

test('offline builds, browser, runner and preflight never inherit live settings', () => {
  const groups = serverTests();
  for (const level of ['T0', 'T1', 'T2', 'T3', 'preflight']) {
    const commands = [];
    runLevel([level], env, (args, childEnv) => {
      assert.deepEqual(childEnv, { PATH: 'fixture' });
      commands.push(args);
    });
    const files =
      level === 'preflight'
        ? [
            'apps/server/test/real-execution.test.mjs',
            'apps/server/test/real-preflight.test.mjs',
            'apps/server/test/api.test.mjs',
            ...groups.T3,
          ]
        : groups[level];
    assert.deepEqual(
      commands
        .find(([command]) => command === '--test')
        ?.slice(1)
        .sort(),
      files.sort(),
    );
    assert.equal(
      commands.some(([command]) => command === 'tools/test-e2e.mjs'),
      level === 'T1',
    );
    assert.equal(
      commands.some((args) => args.includes('test:runner')),
      level === 'T2' || level === 'preflight',
    );
  }
});

test('invalid syntax or missing evidence variables stop before any child starts', () => {
  const calls = [];
  for (const args of [
    [],
    ['T1', '--live'],
    ['T4', 'execution'],
    ['T4', 'unknown', '--live'],
    ['T4', 'mixed', '--live'],
    ['T5', 'revision', '--live', 'mixed'],
  ]) {
    assert.throws(() => runLevel(args, env, (...call) => calls.push(call)), /--live/);
  }
  for (const key of ['WORKOS_G1_EVIDENCE', 'WORKOS_G2_EVIDENCE']) {
    const missing = { ...env, [key]: '' };
    assert.throws(() => runLevel(['T4', 'delivery', '--live'], missing, (...call) => calls.push(call)));
  }
  assert.deepEqual(calls, []);
});

test('real cases select one named browser scenario with only the required evidence', async () => {
  for (const [key, item] of Object.entries(liveCases)) {
    const commands = [];
    runLevel([item.level, key, '--live'], env, (args, childEnv) => commands.push({ args, childEnv }));
    const expected = { PATH: 'fixture', WORKOS_G1_EVIDENCE: 'g1' };
    if (!['execution', 'verification'].includes(key)) expected.WORKOS_G2_EVIDENCE = 'g2';
    if (['attachment', 'revision', 'mixed'].includes(key)) expected.WORKOS_TEST_LOCAL_CODEX = '1';
    assert.deepEqual(commands, [
      { args: ['--run', 'build'], childEnv: { PATH: 'fixture' } },
      { args: ['tools/test-e2e.mjs', '--live', key], childEnv: expected },
    ]);
    const selected = await liveEnvironment(key, env, (g1, g2) => {
      assert.equal(g1, 'g1');
      assert.equal(g2, expected.WORKOS_G2_EVIDENCE);
      return { profile: { workspace_modes: ['worktree'] }, review: g2 };
    });
    assert.deepEqual(selected, expected);
  }
});

test('matching G1, G2 and worktree capabilities are checked before Playwright starts', async () => {
  await assert.rejects(
    liveEnvironment('verification', env, () => null),
    /G1/,
  );
  await assert.rejects(
    liveEnvironment('mixed', env, () => ({ profile: {} })),
    /G2/,
  );
  const local = () => ({ profile: { workspace_modes: ['local'] }, review: 'ok' });
  for (const key of ['execution', 'delivery'])
    await assert.rejects(liveEnvironment(key, env, local), /worktree/);
  await liveEnvironment('verification', env, local);
  await liveEnvironment('attachment', env, local);
});
