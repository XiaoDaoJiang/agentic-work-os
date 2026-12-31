import test from 'node:test';
import assert from 'node:assert/strict';
import { roundText } from '../src/conversation-round.ts';

test('整轮逐项列出公开回复，不带文件、内部推理或其他轮次', () => {
  assert.equal(
    roundText({
      text: '核对',
      reply: '初稿',
      additionalReplies: ['复核', '结论'],
      reasoning: '内部',
      previews: [{ name: '附件' }],
    }),
    '提问：核对\n回复 1：初稿\n回复 2：复核\n回复 3：结论',
  );
});
