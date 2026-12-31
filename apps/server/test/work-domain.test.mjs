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
const pending = {
  id: 'second',
  latestId: 'second',
  delivery: 'matched',
  archived: false,
  state: 'ready',
  active: { id: 'second', state: 'waiting_review' },
  locked: false,
  result: answer,
};
const workActions = (facts) => inspectAttempt(facts).actions;

test('W3 only the current running attempt can stop, an unknown resource cannot start another attempt', () => {
  const running = { ...pending, state: 'running', locked: true, active: { id: 'second', state: 'running' } };
  assert.deepEqual(workActions(running), ['cancel']);
  assert.deepEqual(workActions({ ...running, latestId: 'third' }), []);
  assert.equal(blocksStart(running.active), true);
  assert.equal(blocksStart(pending.active), false);
  assert.equal(blocksStart(null), false);
  assert.deepEqual(workActions({ ...pending, locked: true }), ['reject']);
  assert.deepEqual(workActions({ ...pending, active: running.active }), []);
  assert.deepEqual(workActions({ ...pending, active: running.active, state: 'accepted' }), ['archive']);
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

test('W6 an undecided version needs a human decision and only matching results can be accepted', () => {
  assert.equal(attemptState('waiting_review', false, null), 'ready');
  assert.equal(attemptState('succeeded', true, 'revise'), 'retained');
  assert.equal(attemptState('completed', false, 'revise'), 'retained');
  assert.equal(attemptState('succeeded', true, 'reject'), 'rejected');
  const kept = { ...pending, state: 'retained', active: null, latestId: 'third' };
  assert.deepEqual(inspectAttempt(kept).result, answer);
  assert.deepEqual(workActions(kept), []);
  assert.equal(inspectAttempt({ ...kept, delivery: 'missing' }).result, null);
  assert.equal(attemptState('succeeded', false, null), 'failed');
  assert.equal(attemptState('completed', false, null), 'failed');
  assert.equal(attemptState('completed', false, 'accept'), 'accepted');
  assert.deepEqual(workActions(pending), ['revise', 'reject', 'accept']);
  assert.deepEqual(workActions({ ...pending, delivery: 'unmatched' }), ['revise', 'reject']);
  assert.deepEqual(workActions({ ...pending, delivery: 'matched' }), ['revise', 'reject', 'accept']);
  assert.deepEqual(workActions({ ...pending, delivery: 'missing', result: null }), []);
  assert.deepEqual(inspectAttempt(pending).withoutAccess, []);
  const missing = inspectAttempt({ ...pending, state: 'accepted', delivery: 'missing' });
  assert.equal(missing.result, null);
  assert.deepEqual(missing.actions, ['archive']);
});

test('W7 W8 viewing a prior version, archiving and cleaning up never replace a decision', () => {
  const prior = { ...pending, state: 'accepted', latestId: 'third', active: null };
  for (const action of ['cancel', 'accept', 'reject', 'revise', 'archive', 'restore']) {
    assert.equal(targetConflict(action, prior.id, prior.latestId, true), 'STALE_WORK_ATTEMPT');
  }
  assert.equal(targetConflict('download', prior.id, prior.latestId, false), 'PACKAGE_MISMATCH');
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

test('W4 W6 a plain answer can be reviewed using work facts alone', () => {
  const facts = {
    id: 'local',
    latestId: 'local',
    active: null,
    locked: false,
    archived: false,
    state: 'ready',
    result: answer,
    delivery: 'matched',
  };
  assert.deepEqual(inspectAttempt(facts).result, answer);
  assert.deepEqual(workActions(facts), ['revise', 'reject', 'accept']);
  assert.deepEqual(workActions({ ...facts, state: 'accepted', cleaned: true }), [
    'download',
    'archive',
    'revise',
  ]);
  assert.deepEqual(workActions({ ...facts, delivery: 'unmatched' }), ['revise', 'reject']);
  assert.equal(inspectAttempt({ ...facts, delivery: 'missing' }).result, null);
});

test('会话归属检查整棵子树、项目和循环，调低限制后仍可移回主层', async () => {
  const { placementError } = await import('../src/conversation-tree.ts');
  const chats = [
    { id: 'a', project: '甲' },
    { id: 'b', project: '甲', parentId: 'a' },
    { id: 'c', project: '甲', parentId: 'b' },
    { id: 'd', project: '甲' },
  ];
  const check = (chat, parent, limit) => placementError(chats, chat, parent, limit);
  assert.equal(check(chats[1], 'd', 2), undefined);
  assert.match(check(chats[0], 'd', 2), /上限/);
  assert.equal(check(chats[0], 'd', 3), undefined);
  assert.match(check(chats[0], 'c', 3), /循环/);
  assert.match(check({ id: 'new', project: '乙' }, 'b', 3), /项目/);
  assert.equal(check(chats[1], undefined, 1), undefined);
});

test('仅在来源可读且原选择仍可核对时沿用旧版', async () => {
  const { checkQuote } = await import('../dist/conversation-source.js');
  const quote = {
    sourceId: 'A',
    turnId: '1',
    selectedBy: 'user',
    version: 'old',
    scope: 'selection',
    start: 0,
    end: 2,
    excerpt: '原句',
  };
  const source = { id: 'A', turns: [{ id: '1', reply: '原句，新内容' }] };
  assert.equal(checkQuote(quote, source), 'updated');
  assert.equal(checkQuote(quote, undefined), 'unavailable');
  assert.equal(checkQuote(quote, { ...source, id: 'B' }), 'unavailable');
  assert.equal(checkQuote({ ...quote, version: undefined }, source), 'legacy');
  assert.equal(checkQuote({ ...quote, scope: 'reply' }, source), 'unavailable');
  source.turns[0].reply = '别的原句';
  assert.equal(checkQuote(quote, source), 'unavailable');
});
