import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Conversations } from '../dist/conversations.js';

test('分支只带截止轮历史与成果，重启后独立继续并保留原稿与目录', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-branch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'chat.sqlite');
  writeFileSync(join(dir, '报价'), '当前版本');
  const db = new DatabaseSync(path);
  try {
    const chats = new Conversations(db);
    const { id } = chats.change({ action: 'create', project: dir });
    const first = chats.change({ id, action: 'submit', text: '初稿', revision: 0, demo: 'html' });
    chats.change({ id, action: 'submit', text: '调价', revision: 1, demo: 'audio' });
    chats.change({ id, action: 'submit', text: '讨论', revision: 2, demo: 'busy' });
    const original = chats.change({ id, action: 'draft', text: '未提交', revision: 3 });
    const turnId = first.turns[0].id;
    const request = { action: 'branch', id, revision: 4, turnId };
    assert.throws(() => chats.change({ ...request, turnId: original.turns[2].id }), /尚未结束/);
    assert.throws(() => chats.change({ ...request, revision: 1 }), /更新/);
    const branch = chats.change(request);
    assert.deepEqual(
      branch.turns.map((t) => t.text),
      ['初稿'],
    );
    assert.deepEqual(branch.turns[0].previews, first.turns[0].previews);
    assert.notEqual(branch.turns[0].id, turnId);
    assert.equal(branch.runState, undefined);
    assert.equal(branch.draft, '');
    execFileSync(process.execPath, [
      '--input-type=module',
      '-e',
      `
      import { DatabaseSync } from 'node:sqlite';
      import { Conversations } from '${new URL('../dist/conversations.js', import.meta.url)}';
      const db = new DatabaseSync(process.argv[1]);
      new Conversations(db).change({ id: process.argv[2], action: 'submit', revision: 0, text: '另案' });
      db.close();
    `,
      path,
      branch.id,
    ]);
    const saved = chats.get(branch.id);
    assert.deepEqual(saved.branchFrom, { id, turnId, round: 1 });
    assert.deepEqual(
      saved.turns.map((t) => t.text),
      ['初稿', '另案'],
    );
    assert.deepEqual(chats.get(id), original);
  } finally {
    db.close();
  }
  assert.deepEqual(readdirSync(dir).sort(), ['chat.sqlite', '报价']);
  assert.equal(readFileSync(join(dir, '报价'), 'utf8'), '当前版本');
});
