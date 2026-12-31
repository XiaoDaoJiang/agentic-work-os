import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Conversations } from '../dist/conversations.js';
import { visibleEdges } from '../dist/work-contract.js';

test('删除归档来源保留独立摘录，删除目标后重启也不能恢复正文或预览', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-delete-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'demo.sqlite');
  const db = new DatabaseSync(path);
  const chats = new Conversations(db);
  const create = (parentId) => chats.change({ action: 'create', project: '预算', parentId });
  const change = (chat, action, extra) =>
    chats.change({ id: chat.id, revision: chat.revision, text: '', action, ...extra });
  const a = change(create(), 'submit', { text: '来源' });
  const child = create(a.id);
  function copy(text) {
    const { id: turnId, reply: excerpt } = a.turns[0];
    const draft = change(create(), 'quote', {
      sourceId: a.id,
      turnId,
      scope: 'reply',
      excerpt,
      start: 0,
      end: excerpt.length,
    });
    return change(draft, 'submit', { text, demo: 'html' });
  }
  const entry = change(child, 'quote', {
    sourceId: a.id,
    turnId: a.turns[0].id,
    scope: 'conversation',
    excerpt: '',
  });
  const query = change(entry, 'submit', { text: '仅入口' });
  const b = copy('保留');
  const c = copy('清除');
  assert.equal(visibleEdges(chats.list()).length, 3);
  assert.throws(() => change(a, 'delete'), /归档/);
  change(a, 'archive');
  assert.throws(() => change(a, 'delete', { revision: 0 }), /更新/);
  change(a, 'delete');
  assert.throws(() => chats.get(a.id), /已删除/);
  assert.equal(chats.get(child.id).parentId, undefined);
  assert.throws(
    () =>
      change(query, 'queryQuote', {
        quoteId: query.turns[0].quotes[0].id,
        turnId: a.turns[0].id,
      }),
    /来源不可用/,
  );
  for (const target of [b, c]) {
    const quote = chats.get(target.id).turns[0].quotes[0];
    assert.equal(quote.excerpt, a.turns[0].reply);
    assert.equal(quote.sourceStatus, 'deleted');
  }
  change(b, 'deleteExcerpt', { quoteId: b.turns[0].quotes[0].id });
  change(c, 'archive');
  change(c, 'delete');
  db.close();
  const output = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { DatabaseSync } from 'node:sqlite';
    import { Conversations } from '${new URL('../dist/conversations.js', import.meta.url)}';
    const db = new DatabaseSync(process.argv[1]);
    console.log(JSON.stringify(new Conversations(db).list()));
    db.close();
  `,
      path,
    ],
    { encoding: 'utf8' },
  );
  const remaining = JSON.parse(output);
  assert.deepEqual(
    remaining.map((chat) => chat.id),
    [b.id, child.id],
  );
  assert.equal(visibleEdges(remaining).length, 0);
  assert.equal(remaining[0].turns[0].quotes[0].sourceStatus, 'erased');
  assert.ok(!output.includes(c.turns[0].previews[0].id));
  assert.ok(!output.includes('清除'));
});
test('第二条回复按身份取材，撤权后不能重读或发送，独立摘录另行核权', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const chats = new Conversations(db);
  const create = () => chats.change({ action: 'create', project: '演示' });
  const change = (chat, action, extra) =>
    chats.change({ id: chat.id, revision: chat.revision, text: '', action, ...extra });
  const a = change(create(), 'submit', { text: '来源', demo: 'multiple' });
  const turn = a.turns[0];
  const excerpt = '演示 · 已复核';
  const quote = {
    sourceId: a.id,
    turnId: turn.id,
    replyId: turn.replyIds[1],
    scope: 'reply',
    start: 0,
    end: excerpt.length,
    excerpt,
  };
  const b = change(change(create(), 'quote', quote), 'submit', { text: '目标' });
  const c = change(create(), 'quote', quote);
  assert.equal(b.turns[0].quotes[0].replyId, quote.replyId);
  const revoke = (id, right) =>
    db.prepare('INSERT INTO conversation_revocations VALUES (?,?)').run(id, right);
  revoke(a.id, 'read');
  assert.ok(!chats.list().some((chat) => chat.id === a.id));
  assert.throws(() => chats.get(a.id));
  assert.throws(() => change(create(), 'quote', quote));
  assert.throws(() => change(c, 'submit', { text: '禁止发送' }));
  assert.equal(chats.get(c.id).draftQuotes[0].excerpt, '');
  assert.equal(chats.get(b.id).turns[0].quotes[0].excerpt, excerpt);
  revoke(b.id, 'retain');
  assert.equal(chats.get(b.id).turns[0].quotes[0].excerpt, '');
  assert.throws(() => change(b, 'quote', quote));
});
