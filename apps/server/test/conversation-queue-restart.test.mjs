import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Conversations } from '../dist/conversations.js';

test('进程重启后队列暂停，明确恢复后按原位置逐条推进', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-queue-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'queue.sqlite');
  execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    `
    import { DatabaseSync } from 'node:sqlite';
    import { Conversations } from '${new URL('../dist/conversations.js', import.meta.url)}';
    const db = new DatabaseSync(process.argv[1]);
    const chats = new Conversations(db);
    const { id } = chats.change({ action: 'create', project: '报价' });
    chats.change({ id, action: 'submit', text: '原轮', revision: 0, demo: 'busy' });
    chats.change({ id, action: 'submit', text: '甲', revision: 1 });
    const { queue } = chats.change({ id, action: 'submit', text: '乙', revision: 2 });
    chats.change({ id, action: 'editQueued', itemId: queue[0].id, text: '新甲', revision: 3 });
    chats.change({ id, action: 'withdrawQueued', itemId: queue[1].id, text: '', revision: 4 });
    db.close();
  `,
    path,
  ]);
  const db = new DatabaseSync(path);
  try {
    const chats = new Conversations(db);
    let [chat] = chats.list();
    assert.deepEqual(
      chat.queue.map((q) => q.text),
      ['新甲', '乙'],
    );
    for (const result of ['approval', 'failed', 'stopped', 'completed', 'completed']) {
      chat = chats.change({ id: chat.id, revision: chat.revision, action: 'demoResult', result, text: '' });
      if (result !== 'completed') assert.equal(chat.turns.length, 1);
    }
    assert.deepEqual(
      chat.turns.map((q) => q.text),
      ['原轮', '新甲'],
    );
    assert.equal(chat.runState, undefined);
  } finally {
    db.close();
  }
});

test('删除 B 的待发摘录后重启、重建索引仍暂停，A 和 C 的正文保留', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-excerpt-'));
  let reopened;
  t.after(() => {
    reopened?.close();
    if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const path = join(dir, 'quotes.sqlite');
  const db = new DatabaseSync(path);
  const chats = new Conversations(db);
  const create = (project) => chats.change({ action: 'create', project }).id;
  const submit = (id, revision, demo) => chats.change({ id, revision, action: 'submit', text: '演示', demo });
  const a = create('A');
  const b = create('B');
  const c = create('C');
  const turn = submit(a, 0).turns[0];
  submit(b, 0, 'busy');
  for (const id of [b, c]) {
    const revision = chats.get(id).revision;
    const draft = chats.change({
      id,
      action: 'quote',
      sourceId: a,
      turnId: turn.id,
      revision,
      scope: 'selection',
      start: 0,
      end: 2,
      excerpt: '演示',
      text: '',
    });
    assert.throws(() =>
      chats.change({
        id,
        action: 'deleteExcerpt',
        quoteId: draft.draftQuotes[0].id,
        revision: draft.revision,
        text: '',
      }),
    );
    submit(id, draft.revision);
  }
  const item = chats.get(b);
  chats.change({
    id: b,
    revision: item.revision,
    action: 'deleteExcerpt',
    text: '',
    quoteId: item.queue[0].quotes[0].id,
  });
  db.close();
  execFileSync(process.execPath, [
    '-e',
    "const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]); db.exec('PRAGMA shrink_memory; REINDEX'); db.close()",
    path,
  ]);
  reopened = new DatabaseSync(path);
  const restored = new Conversations(reopened);
  const paused = restored.change({
    id: b,
    action: 'demoResult',
    result: 'completed',
    revision: restored.get(b).revision,
    text: '',
  });
  assert.equal(paused.runState, 'blocked');
  assert.equal(paused.queue[0].quotes[0].excerpt, undefined);
  assert.equal(paused.turns.length, 1);
  assert.equal(restored.get(a).turns[0].reply, turn.reply);
  assert.equal(restored.get(c).turns[0].quotes[0].excerpt, '演示');
});
