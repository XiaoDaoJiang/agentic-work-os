import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attemptState,
  blocksStart,
  inspectAttempt,
  nextRequirements,
  revisionSource,
  targetConflict,
} from '../src/work-domain.ts';

test('W5 a repeated multiline instruction belongs to continuing requirements only once', () => {
  const prior = '预定周六\n参加者为儿童\n安排监护人';
  assert.equal(
    nextRequirements('读书会', {
      mode: 'codex',
      requirements: prior,
      instruction: '参加者为儿童\n安排监护人',
    }),
    prior,
  );
});

const answer = { summary: '周六下午两点，带一本喜欢的书到院子里。', outputs: [] };
const file = { name: '邀请.txt', mimeType: 'text/plain', base64: 'V2VsY29tZQ==' };
const pkg = { id: 'invitation', sha256: 'a'.repeat(64) };
const pending = {
  id: 'second',
  latestId: 'second',
  demo: false,
  archived: false,
  state: 'ready',
  active: { id: 'second', state: 'waiting_review' },
  locked: false,
  result: answer,
  pkg,
  check: 'passed',
};
const workActions = (facts) => inspectAttempt(facts).actions;

test('W3 only the current running attempt can stop, an unknown resource cannot start another attempt', () => {
  const running = { ...pending, state: 'running', locked: true, active: { id: 'second', state: 'running' } };
  assert.deepEqual(workActions(running), ['cancel']);
  assert.deepEqual(workActions({ ...running, latestId: 'third' }), []);
  assert.equal(blocksStart(running.active, running.id), true);
  assert.equal(blocksStart(pending.active), true);
  assert.equal(blocksStart(pending.active, pending.id), false);
  assert.deepEqual(workActions({ ...pending, locked: true }), ['reject']);
  assert.deepEqual(workActions({ ...running, state: 'interrupted', active: null, result: null }), [
    'archive',
  ]);
});

test('W4 a result may be text, one file or many files, never an empty or unfinished answer', () => {
  for (const content of [
    answer,
    { summary: '', outputs: [file] },
    {
      summary: '附件',
      outputs: [file, { ...file, name: '雨天安排.txt' }],
    },
  ]) {
    assert.deepEqual(inspectAttempt({ ...pending, result: content }).result, content);
  }
  for (const result of [
    { summary: '  ', outputs: [] },
    { summary: '附件', outputs: [{}] },
  ]) {
    const view = inspectAttempt({ ...pending, result });
    assert.equal(view.result, null);
    assert.deepEqual(view.actions, ['reject']);
  }
  for (const state of ['failed', 'interrupted', 'cancelled', 'running']) {
    assert.equal(inspectAttempt({ ...pending, state }).result, null);
  }
});

test('W5 only the newest readable version can supply a revision', () => {
  const recent = [
    { id: 'failed', readable: false },
    { id: 'damaged', readable: false },
    { id: 'second', readable: true },
    { id: 'first', readable: true },
  ];
  assert.equal(revisionSource(recent), 'second');
  assert.equal(revisionSource(recent.slice(0, 2)), undefined);
});

test('W6 an undecided version needs a human decision and a real result stays bound to its package', () => {
  assert.equal(attemptState('waiting_review', false, null), 'ready');
  assert.equal(attemptState('succeeded', true, 'revise'), 'retained');
  assert.equal(attemptState('completed', false, 'revise'), 'retained');
  assert.equal(attemptState('succeeded', true, 'reject'), 'rejected');
  const kept = { ...pending, state: 'retained', decided: pkg, active: null, latestId: 'third' };
  assert.deepEqual(inspectAttempt(kept).result, answer);
  assert.deepEqual(workActions(kept), []);
  assert.equal(inspectAttempt({ ...kept, decided: undefined }).result, null);
  assert.equal(attemptState('succeeded', false, null), 'failed');
  assert.equal(attemptState('completed', false, null), 'failed');
  assert.equal(attemptState('completed', false, 'accept'), 'accepted');
  assert.deepEqual(workActions(pending), ['revise', 'reject', 'accept']);
  assert.deepEqual(workActions({ ...pending, check: 'changed' }), ['revise', 'reject']);
  assert.deepEqual(workActions({ ...pending, check: 'failed' }), ['revise', 'reject', 'accept']);
  assert.deepEqual(workActions({ ...pending, pkg: undefined, result: null }), []);
  assert.deepEqual(inspectAttempt(pending).withoutAccess, []);
  for (const decided of [
    { ...pkg, id: 'other' },
    { ...pkg, sha256: 'b'.repeat(64) },
  ]) {
    const view = inspectAttempt({ ...pending, state: 'accepted', decided });
    assert.equal(view.result, null);
    assert.deepEqual(view.actions, ['archive']);
  }
});

test('W7 W8 viewing a prior version, archiving and cleaning up never replace a decision', () => {
  const prior = { ...pending, state: 'accepted', decided: pkg, latestId: 'third', active: null };
  const request = { runId: prior.id, packageHash: pkg.sha256 };
  for (const action of ['cancel', 'accept', 'reject', 'revise', 'archive', 'restore']) {
    assert.equal(targetConflict(action, request, prior.latestId, pkg.sha256), 'STALE_WORK_ATTEMPT');
  }
  assert.equal(targetConflict('download', request, prior.latestId, 'b'.repeat(64)), 'PACKAGE_MISMATCH');
  assert.deepEqual(workActions(prior), ['download', 'cleanup']);
  assert.deepEqual(workActions({ ...prior, cleaned: true }), ['download']);
  assert.deepEqual(workActions({ ...prior, locked: true }), []);
  assert.deepEqual(workActions({ ...prior, result: null }), []);
  assert.deepEqual(workActions({ ...prior, archived: true, latestId: prior.id }), [
    'download',
    'cleanup',
    'restore',
  ]);
});
