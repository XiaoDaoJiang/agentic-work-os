import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Conversations } from '../dist/conversations.js';

test('共用目录的两轮演示独立推进，客户端离开后进程仍能提出授权请求，目录无写入', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'awos-parallel-'));
  const directory = join(root, 'user');
  mkdirSync(directory);
  const path = join(root, 'app.sqlite');
  let db = new DatabaseSync(path);
  t.after(() => {
    if (db.isOpen) db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const chats = new Conversations(db);
  function start(project, folder) {
    const { id } = chats.change({ action: 'create', project, directory: folder });
    return chats.change({ action: 'submit', id, revision: 0, text: project, demo: 'busy' });
  }
  const a = start('甲', directory);
  const b = start('乙', directory + '/./');
  assert.equal(a.directory, directory);
  assert.equal(b.directory, directory);
  const worker = spawn(process.execPath, ['--input-type=module', '-e', `
    import { DatabaseSync } from 'node:sqlite';
    import { Conversations } from '${new URL('../dist/conversations.js', import.meta.url)}';
    const db = new DatabaseSync(process.argv[1]);
    const chats = new Conversations(db);
    const chat = chats.get(process.argv[2]);
    if (chat.runState !== 'busy') process.exit(1);
    process.stdout.write('ready');
    for await (const _ of process.stdin) {
      chats.change({ action: 'demoResult', id: chat.id, revision: chat.revision, result: 'approval', text: '' });
    }
    db.close();
  `, path, a.id], { windowsHide: true });
  const exit = once(worker, 'exit');
  try {
    await Promise.race([once(worker.stdout, 'data'), exit.then(() => assert.fail('未进入运行状态'))]);
    chats.change({ action: 'demoResult', id: b.id, revision: b.revision, result: 'completed', text: '' });
    db.close();
  } finally {
    worker.stdin.end('continue');
    await exit;
  }
  assert.equal(worker.exitCode, 0);
  db = new DatabaseSync(path);
  const reopened = new Conversations(db);
  assert.equal(reopened.get(a.id).runState, 'approval');
  assert.equal(reopened.get(b.id).runState, undefined);
  assert.deepEqual(readdirSync(directory), []);
});
