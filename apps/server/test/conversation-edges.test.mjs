import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleEdges, exchanges, trace } from '../dist/work-contract.js';

const turn = (id, ...sources) => ({
  id,
  reply: '原句',
  quotes: sources.map((source, index) => ({
    id: id + index,
    sourceId: source[0],
    turnId: source,
    targetId: id[0],
    targetTurnId: id,
    sourceStatus: 'current',
    start: 0,
    end: 2,
    excerpt: '原句',
  })),
});
const edges = visibleEdges([
  { id: 'A', turns: [turn('A1'), turn('A2', 'B1'), turn('A3', 'A1')] },
  { id: 'B', turns: [turn('B1', 'A1', 'A1', 'X1'), turn('B2')] },
  { id: 'C', turns: [turn('C1', 'A2'), turn('C2', 'B2')] },
]);
const ids = (rows) => rows.map(({ quote }) => quote.id);

test('来往按方向分别计数，保留重复引用，排除同会话和不可见来源', () => {
  assert.deepEqual(exchanges(edges, 'B').map(ids), [['A20'], ['B10', 'B11'], ['C20']]);
});

test('只沿同一轮的可见引用追溯，往返后不连接相邻轮次', () => {
  assert.deepEqual(ids(trace(edges, 'C1', 'up')), ['C10', 'A20', 'B10', 'B11']);
  assert.deepEqual(ids(trace(edges, 'B1', 'down')), ['A20', 'C10']);
  assert.deepEqual(ids(trace(edges, 'B2', 'up')), []);
});
test('待发、撤回、已引导分别留证，已转入轮次只计一次', () => {
  const queue = ['pending', 'withdrawn', 'steered', 'submitted'].map((state, i) => ({
    ...turn('B' + (i + 2), 'A1'),
    state,
    receipt: state === 'steered' ? { turnId: 'B1', requestId: 'B4', status: 'received' } : undefined,
  }));
  const rows = visibleEdges([
    { id: 'A', turns: [turn('A1')] },
    { id: 'B', turns: [turn('B1'), turn('B5', 'A1')], queue },
  ]);
  assert.deepEqual(
    rows.map((e) => e.state),
    ['submitted', 'pending', 'withdrawn', 'steered'],
  );
  assert.equal(rows[3].to, 1);
});
