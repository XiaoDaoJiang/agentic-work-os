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
