import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { evaluatePractices } from '../dist/work-evaluation.js';
const cases = ['新一周', '缺证据', '临时改格式', '跨项目撤回', '无关任务'];
const samples = cases.flatMap((caseId, i) =>
  ['A', 'B'].map((arm) => ({
    caseId,
    arm,
    repeat: 1,
    configuration: '相同模型/工具/权限',
    budget: 7,
    usable: arm === 'B' || i !== 1,
    minutes: (arm === 'A' ? [8, 9, 3, 5, 5] : [5, 6, 2, 5, 5])[i],
    cost: [4, 5, 3, 3, 4][i],
    critical: false,
  })),
);
test('paired evaluation charges failed attempts, checks scope errors and rejects invalid data', () => {
  const good = evaluatePractices(samples, 14);
  assert.deepEqual(good.A, { usable: 4, minutes: 30, cost: 19, costPerUsable: 4.75 });
  assert.deepEqual(good.B, { usable: 5, minutes: 23, cost: 19, costPerUsable: 3.8 });
  assert.equal(good.pairs, 5);
  assert.equal(good.minutesSaved, 7);
  assert.equal(good.breakEvenTasks, 10);
  const replace = (fields) => samples.map((row, i) => (i === 1 ? { ...row, ...fields } : row));
  const blocked = evaluatePractices(replace({ critical: true }), 14);
  assert.equal(blocked.stop, true);
  assert.equal(blocked.breakEvenTasks, null);
  assert.equal(blocked.B.usable, 4);
  assert.equal(evaluatePractices(samples.map((row) => ({ ...row, usable: false }))).B.costPerUsable, null);
  for (const rows of [
    [],
    samples.slice(1),
    [...samples, samples[0]],
    replace({ budget: 9 }),
    replace({ configuration: 'changed' }),
    replace({ arm: 'A' }),
    replace({ minutes: -1 }),
    replace({ cost: null }),
    replace({ cost: Infinity }),
    replace({ repeat: 0 }),
  ])
    assert.throws(() => evaluatePractices(rows));
});
test('JSON and line-delimited CLI input yield the same score and same error', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'work-practices-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const read = (rows, format) => {
    const path = join(dir, 'sample.' + format);
    writeFileSync(
      path,
      format === 'json' ? JSON.stringify(rows) : rows.map((row) => JSON.stringify(row)).join('\n'),
    );
    const cmd = spawnSync(process.execPath, ['tools/evaluate-practices.mjs', path, '14'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    return { status: cmd.status, report: JSON.parse(cmd.stdout) };
  };
  for (const rows of [samples, samples.slice(1)]) {
    const result = read(rows, 'json');
    assert.deepEqual(result, read(rows, 'jsonl'));
    assert.equal(result.status, rows === samples ? 0 : 2);
    if (result.status === 0) assert.deepEqual(result.report, evaluatePractices(rows, 14));
    else assert.equal(result.report.error, 'UNPAIRED');
  }
});
