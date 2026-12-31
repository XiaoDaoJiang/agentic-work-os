import type { Turn, Conversation } from '../../server/src/work-contract';
import { label } from './conversation-tabs';
import React from 'react';
import type { Routing } from './conversation-quotes';
import { roundText } from '../../server/src/work-contract';
import { useBranch } from './conversation-branch';

export type GraphActions = { routing: Routing; created: (chat: Conversation) => void };
const mime = 'application/x-awos-turn';
export function dropTurn(chats: Conversation[], accept: (id: string) => void) {
  return {
    onDragOver(e: React.DragEvent) {
      if (e.dataTransfer.types.includes(mime)) e.preventDefault();
    },
    onDrop(e: React.DragEvent) {
      if (!e.dataTransfer.types.includes(mime)) return;
      e.preventDefault();
      e.stopPropagation();
      const id = e.dataTransfer.getData(mime);
      if (findTurn(chats, id)) accept(id);
    },
  };
}
export function findTurn(chats: Conversation[], id: string) {
  const source = chats.find((c) => c.turns.some((t) => t.id === id));
  if (!source) return;
  const index = source.turns.findIndex((t) => t.id === id);
  if (source.runState && index === source.turns.length - 1) return;
  return { source, turn: source.turns[index]!, round: index + 1 };
}
export function draftRound(routing: Routing, target: string, id: string) {
  const node = findTurn(routing.chats, id);
  if (!node || node.turn.interrupted || !node.turn.reply) return;
  routing.transfer({
    target,
    action: {
      action: 'quote',
      sourceId: node.source.id,
      turnId: id,
      scope: 'round',
      start: 0,
      end: node.turn.reply.length,
      excerpt: roundText(node.turn),
    },
  });
}
export function dragTurn(id: string) {
  return { draggable: true, onDragStart: (e: React.DragEvent) => e.dataTransfer.setData(mime, id) };
}
export function GraphBranch({
  routing,
  created,
  id,
  close,
}: GraphActions & { id: string; close: () => void }) {
  const node = findTurn(routing.chats, id);
  const branch = useBranch(node!.source, routing, created, close);
  const initial = React.useRef(() => branch.start(node!.round));
  React.useEffect(() => initial.current(), []);
  return branch.preview;
}
export function useGraphResults(chats: Conversation[], selected: string) {
  const [person, name] = React.useState('');
  const [pair, compare] = React.useState<string[]>([]);
  const [plan, prepare] = React.useState({ id: '', mode: '' });
  const versions = chats.flatMap((source) =>
    source.turns.flatMap((turn, i) =>
      turn.reply && !turn.interrupted && !(source.runState && i === source.turns.length - 1)
        ? [{ turn, title: label(source) + ' · 第 ' + (i + 1) + ' 轮', round: i + 1 }]
        : [],
    ),
  );
  const version = (id: string) => versions.find((v) => v.turn.id === id);
  const left = version(pair[0] ?? ''),
    right = version(pair[1] ?? ''),
    chosen = version(plan.id);
  return {
    target: (id: string) =>
      dropTurn(chats, (from) => {
        if (from !== id && version(from) && version(id)) compare([from, id]);
      }),
    panel: (
      <>
        <div className="pane-controls">
          {version(selected) && (
            <select aria-label="对比版本" value="" onChange={(e) => compare([selected, e.target.value])}>
              <option value="" disabled>
                选择另一版比较
              </option>
              {versions
                .filter((v) => v.turn.id !== selected)
                .map((v) => (
                  <option key={v.turn.id} value={v.turn.id}>
                    {v.title}
                  </option>
                ))}
            </select>
          )}
          <label>
            参与者
            <input value={person} onChange={(e) => name(e.target.value)} />
          </label>
          {['准备交接', '准备委派'].map((mode) => (
            <button
              key={mode}
              {...dropTurn(chats, (id) => {
                if (version(id)) prepare({ id, mode });
              })}
              aria-disabled={!version(selected)}
              onClick={() => {
                if (version(selected)) prepare({ id: selected, mode });
              }}
            >
              {mode === '准备交接' && person ? '交给 ' + person : mode}
            </button>
          ))}
        </div>
        {left && right && (
          <section aria-label="图上比较">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', overflowWrap: 'anywhere' }}>
              {[left, right].map(({ title, turn }) => (
                <div key={turn.id}>
                  <strong>{title}</strong>
                  <p>{roundText(turn)}</p>
                </div>
              ))}
            </div>
            <button onClick={() => compare([])}>关闭比较</button>
          </section>
        )}
        {chosen && (
          <Preparation
            person={person}
            key={plan.mode + plan.id}
            mode={plan.mode}
            title={chosen.title}
            round={chosen.round}
            turn={chosen.turn}
            close={() => prepare({ id: '', mode: '' })}
          />
        )}
      </>
    ),
  };
}

function Preparation({
  person,
  mode,
  turn,
  title,
  round,
  close,
}: {
  person: string;
  mode: string;
  turn: Turn;
  title: string;
  round: number;
  close: () => void;
}) {
  const [include, set] = React.useState(false);
  const [next, edit] = React.useState('');
  const [owner, assign] = React.useState('');
  return (
    <fieldset aria-label={mode}>
      <legend>
        {mode} · {title} · 仅本地预览
      </legend>
      <p>参与者 · {person || '待指定'}</p>
      <label>
        下一步
        <input value={next} onChange={(e) => edit(e.target.value)} />
      </label>
      {mode === '准备委派' && (
        <label>
          结果交给
          <input value={owner} onChange={(e) => assign(e.target.value)} />
        </label>
      )}
      <label>
        <input type="checkbox" checked={include} onChange={(e) => set(e.target.checked)} />
        附上正文
      </label>
      <div role="group" aria-label="对方可见">
        第 {round} 轮 · {next} {owner && '结果交给 ' + owner}
        {include && [turn.reply, ...(turn.additionalReplies ?? [])].map((s, i) => <p key={i}>{s}</p>)}
      </div>
      <small>未发送、未执行、未授权、未交付。送出的副本不可撤回。</small>
      <button onClick={close}>取消准备</button>
    </fieldset>
  );
}
