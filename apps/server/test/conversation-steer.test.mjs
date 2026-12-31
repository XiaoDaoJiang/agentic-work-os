import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Conversations } from '../dist/conversations.js';

for (const scenario of ['不可用', '已结束', '回执轮次不符', '收到']) {
  test('转引导只投原轮 · ' + scenario, (t) => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    const calls = [];
    const chats = new Conversations(
      db,
      scenario === '不可用'
        ? null
        : (request) => {
            calls.push(request);
            if (scenario === '已结束') return null;
            return { turnId: scenario === '收到' ? turn.id : 'other' };
          },
    );
    const { id } = chats.change({ action: 'create', project: '核对' });
    const [turn] = chats.change({ id, action: 'submit', revision: 0, text: '原轮', demo: 'busy' }).turns;
    chats.change({ id, action: 'submit', revision: 1, text: '前项' });
    const before = chats.change({ id, action: 'submit', revision: 2, text: '后项' });
    const itemId = before.queue[1].id;
    const request = { id, action: 'steerQueued', revision: 3, itemId, text: '', expectedTurnId: turn.id };
    assert.throws(() => chats.change({ ...request, expectedTurnId: 'old' }));
    assert.equal(calls.length, 0);
    if (scenario === '收到') {
      assert.equal(chats.change(request).queue[1].receipt.turnId, turn.id);
      assert.throws(() => chats.change(request));
    } else {
      assert.throws(() => chats.change(request), { code: 'STEER_UNAVAILABLE' });
      assert.deepEqual(chats.get(id), before);
    }
    assert.deepEqual(
      calls,
      scenario === '不可用'
        ? []
        : [
            {
              method: 'turn/steer',
              id: itemId,
              params: { threadId: id, expectedTurnId: turn.id, input: [{ type: 'text', text: '后项' }] },
            },
          ],
    );
  });
}
