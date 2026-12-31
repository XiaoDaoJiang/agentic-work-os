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
