import type { Turn } from './work-contract.js';

export function roundText(turn: Turn) {
  return [
    '提问：' + turn.text,
    ...[turn.reply, ...(turn.additionalReplies ?? [])].map((reply, i) => '回复 ' + (i + 1) + '：' + reply),
  ].join('\n');
}
