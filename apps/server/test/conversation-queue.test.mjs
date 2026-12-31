import test from 'node:test';
import assert from 'node:assert/strict';
import { canAdvance } from '../dist/conversation-queue.js';

test('仅正常结束且全部选择仍可核对才继续队首', () => {
  for (const state of ['failed', 'stopped', 'approval', 'unknown'])
    assert.equal(canAdvance(state, []), false);
  for (const sourceStatus of ['legacy', 'unavailable', undefined])
    assert.equal(canAdvance('completed', [{ sourceStatus: 'current' }, { sourceStatus }]), false);
  assert.equal(canAdvance('completed', [{ sourceStatus: 'updated' }]), true);
});

test('同一引用转入轮次后，删除摘录只在两处保留这次引用的事实', async () => {
  const { deleteExcerpt } = await import('../dist/conversation-queue.js');
  const quote = {
    id: 'b1',
    targetId: 'B',
    targetTurnId: '2',
    sourceId: 'A',
    turnId: '1',
    excerpt: '旧报价',
    start: 0,
    end: 3,
    version: 'v1',
    sourceStatus: 'current',
  };
  const chat = {
    id: 'B',
    turns: [{ id: '2', quotes: [quote] }],
    queue: [{ id: '2', state: 'submitted', quotes: [{ ...quote }] }],
  };
  deleteExcerpt(chat, 'b1');
  for (const record of [...chat.turns, ...chat.queue]) {
    assert.deepEqual(record.quotes, [{ id: 'b1', targetId: 'B', targetTurnId: '2', sourceStatus: 'erased' }]);
    assert.equal(canAdvance('completed', record.quotes), false);
  }
});
