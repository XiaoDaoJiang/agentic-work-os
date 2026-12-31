import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Conversations } from '../dist/conversations.js';

test('提交独立留存选段，重试只找回原提交', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const chats = new Conversations(db);
  const { id } = chats.change({ action: 'create', project: '评审' });
  const [source] = chats.change({ id, action: 'submit', revision: 0, text: '报价' }).turns;
  const draft = chats.change({
    id,
    action: 'quote',
    text: '复查',
    revision: 1,
    turnId: source.id,
    scope: 'selection',
    start: 0,
    end: 2,
  });
  const request = { id, action: 'submit', revision: 2, text: '复查', submissionId: 'demo' };
  const saved = chats.change(request);
  assert.deepEqual(saved.draftQuotes, []);
  const [quote] = saved.turns[1].quotes;
  assert.equal(quote.excerpt, '演示');
  assert.equal(quote.selectedBy, 'user');
  assert.equal(quote.sourceId, id);
  assert.ok(quote.version);
  assert.equal(quote.version, draft.draftQuotes[0].version);
  assert.equal(quote.targetId, id);
  assert.equal(quote.targetTurnId, saved.turns[1].id);
  assert.deepEqual(chats.change(request), saved);
  assert.throws(() => chats.change({ ...request, text: '其他' }));
});

test('会话入口无正文，按轮取材逐次留证，撤销后重开拒绝读取', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const chats = new Conversations(db);
  const sourceId = chats.change({ action: 'create', project: '甲' }).id;
  const [first] = chats.change({ id: sourceId, action: 'submit', text: '首问', revision: 0 }).turns;
  const [, second] = chats.change({ id: sourceId, action: 'submit', text: '后续', revision: 1 }).turns;
  const { id } = chats.change({ action: 'create', project: '乙' });
  const change = (action, extra = {}) =>
    chats.change({ id, action, text: '复查', revision: chats.get(id).revision, ...extra });
  change('quote', { scope: 'conversation', sourceId, turnId: first.id, excerpt: '' });
  const [entry] = change('submit').turns[0].quotes;
  assert.equal(entry.excerpt, '');
  assert.doesNotMatch(JSON.stringify(entry), /首问|后续|演示/);
  const request = { quoteId: entry.id, turnId: second.id };
  change('queryQuote', request);
  const [, a, b] = change('queryQuote', request).turns[0].quotes;
  assert.notEqual(a.id, b.id);
  assert.equal(a.entryId, entry.id);
  assert.equal(a.turnId, second.id);
  assert.equal(a.excerpt, '提问：后续\n回复 1：演示 · 已记下要求，未读取目录、未执行、未发送。');
  change('revokeQuery', request);
  assert.throws(() => change('queryQuote', request), /撤销/);
  assert.equal(new Conversations(db).get(id).turns[0].quotes.length, 3);
});

test('忙时两条独立排队，编辑保留原文，撤回不形成轮次，丢回包查原提交', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const chats = new Conversations(db);
  const { id } = chats.change({ action: 'create', project: '评审' });
  const send = (revision, text, extra = {}) =>
    chats.change({ id, revision, action: 'submit', text, ...extra });
  const first = send(0, '报价', { demo: 'busy' });
  send(1, '', { action: 'quote', turnId: first.turns[0].id, scope: 'selection', start: 0, end: 2 });
  send(2, '甲', { submissionId: 'a' });
  const queued = send(3, '乙');
  assert.equal(queued.turns.length, 1);
  const [a, b] = queued.queue;
  assert.equal(a.quotes[0].targetTurnId, a.id);
  send(4, '甲改', { action: 'editQueued', itemId: a.id });
  const saved = send(5, '', { action: 'withdrawQueued', itemId: b.id });
  assert.deepEqual(saved.queue.map(q => [q.text, q.state]), [['甲改', 'pending'], ['乙', 'withdrawn']]);
  assert.deepEqual(saved.queue[0].edits, ['甲']);
  assert.deepEqual(send(2, '甲', { submissionId: 'a' }), saved);
  assert.equal(chats.get(id).turns.length, 1);
});

test('转为引导有单独回执，结束后不再进入下一轮', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const chats = new Conversations(db);
  const { id } = chats.change({ action: 'create', project: '核对' });
  const [turn] = chats.change({ id, action: 'submit', revision: 0, text: '原轮', demo: 'busy' }).turns;
  const [item] = chats.change({ id, action: 'submit', revision: 1, text: '核对金额' }).queue;
  const request = { id, action: 'steerQueued', revision: 2, text: '', itemId: item.id, expectedTurnId: turn.id };
  const saved = chats.change(request);
  assert.equal(saved.runState, 'busy');
  assert.equal(saved.queue[0].state, 'steered');
  assert.deepEqual(chats.get(id).queue[0].receipt, { turnId: turn.id, requestId: item.id, status: 'received' });
  assert.throws(() => chats.change(request));
  const done = chats.change({ id, action: 'demoResult', revision: 3, text: '', result: 'completed' });
  assert.deepEqual(done.turns, [turn]);
  assert.equal(done.runState, undefined);
});
