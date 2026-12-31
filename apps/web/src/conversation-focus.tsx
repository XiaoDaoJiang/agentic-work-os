import {
  useGraphResults,
  GraphBranch,
  dropTurn,
  draftRound,
  dragTurn,
  findTurn,
  type GraphActions,
} from './conversation-actions';
import React, { useState } from 'react';
import { label, read, save } from './conversation-tabs';
import { RecordPath, type Props } from './conversation-overview';
import type { Conversation } from '../../server/src/work-contract';

type Input = GraphActions & Props & { chat: Conversation };
export function WorkGraph(props: Input) {
  const key = 'graph.' + props.chat.id + '.open';
  const [open, toggle] = useState(() => read(key) === '1');
  return (
    <details
      className="work-graph"
      open={open}
      onToggle={(e) => {
        toggle(e.currentTarget.open);
        save(key, e.currentTarget.open ? '1' : '');
      }}
    >
      <summary>工作图</summary>
      {open && <Canvas {...props} />}
    </details>
  );
}

function Canvas({ chat, chats, edges, locate, routing, created }: Input) {
  const [cut, preview] = useState('');
  const key = 'graph.' + chat.id + '.';
  const [scope, choose] = useState(() => read(key + 'scope'));
  const [query, search] = useState(() => read(key + 'query'));
  const [selected, select] = useState(() => read(key + 'selected'));
  const [zoom, scale] = useState(() => Number(read(key + 'zoom')) || 1);
  const [large, expand] = useState(false);
  const [line, pick] = useState('');
  const viewport = React.useRef<HTMLDivElement>(null);
  const [offsets, move] = useState<Record<string, { x: number; y: number }>>(() => {
    try {
      return JSON.parse(read(key + 'positions') || '{}') ?? {};
    } catch {
      return {};
    }
  });
  React.useLayoutEffect(() => {
    viewport.current?.scrollTo(Number(read(key + 'x')), Number(read(key + 'y')));
  }, [key]);
  const groups = chats.filter((c) => chats.some((item) => item.parentId === c.id));
  const core = new Set(scope === 'main' ? [chat.id] : scope ? [scope] : chats.map((c) => c.id));
  if (scope && scope !== 'main') {
    for (const id of core) for (const c of chats) if (c.parentId === id) core.add(c.id);
  }
  const rows = edges.filter((e) => core.has(e.target.id) && (scope !== 'main' || core.has(e.source.id)));
  const sources = new Set(rows.map((e) => e.quote.turnId));
  const nodes = chats.flatMap((c) =>
    c.turns.flatMap((turn, i) => {
      const title = (core.has(c.id) ? '' : '外部材料 · ') + label(c) + ' · 第 ' + (i + 1) + ' 轮';
      return core.has(c.id) || sources.has(turn.id) ? [{ turn, title }] : [];
    }),
  );
  const active = nodes.find((n) => n.turn.id === selected);
  const results = useGraphResults(chats, active?.turn.id ?? '');
  const node = findTurn(chats, selected);
  const shown = nodes.filter(({ turn, title }) =>
    [title, turn.text, turn.reply, ...(turn.additionalReplies ?? [])].some((s) => s.includes(query)),
  );
  const outputs = shown.flatMap(({ turn, title }) =>
    (turn.previews ?? []).map((item) => (
      <li key={turn.id + '.' + item.id}>
        <button onClick={() => selectTurn(turn.id)}>
          {title} → {item.name}
        </button>
      </li>
    )),
  );
  function selectTurn(id: string) {
    select(id);
    save(key + 'selected', id);
    pick('');
  }
  const points = shown.map(({ turn, title }, i) => ({
    turn,
    title,
    x: Math.max(0, 20 + (i % 4) * 200 + (offsets[turn.id]?.x || 0)),
    y: Math.max(0, 20 + Math.floor(i / 4) * 96 + (offsets[turn.id]?.y || 0)),
  }));
  const byId = new Map(points.map((p) => [p.turn.id, p]));
  const width = Math.max(1, ...points.map((p) => p.x + 190));
  const height = Math.max(1, ...points.map((p) => p.y + 76));
  function resize(value: number) {
    const next = Math.max(0.02, Math.min(3, value));
    scale(next);
    save(key + 'zoom', String(next));
  }
  function shift(dx: number, dy: number) {
    const point = byId.get(selected);
    if (!point) return;
    const next = {
      ...offsets,
      [selected]: {
        x: (offsets[selected]?.x || 0) + Math.max(-point.x, dx),
        y: (offsets[selected]?.y || 0) + Math.max(-point.y, dy),
      },
    };
    move(next);
    save(key + 'positions', JSON.stringify(next));
  }
  const current = rows.find((e) => e.quote.id === line);
  const replies = active ? [active.turn.reply, ...(active.turn.additionalReplies ?? [])] : [];
  return (
    <div role="region" aria-label="工作图">
      <button className="tool-focus" aria-pressed={large} onClick={() => expand(!large)}>
        {large ? '恢复分栏' : '聚焦工作图'}
      </button>
      <select
        aria-label="查看范围"
        value={scope}
        onChange={(e) => {
          choose(e.target.value);
          save(key + 'scope', e.target.value);
        }}
      >
        <option value="">全部</option>
        <option value="main">主线 · 当前会话</option>
        {groups.map((c) => (
          <option key={c.id} value={c.id}>
            专题 · {label(c)}及子会话
          </option>
        ))}
      </select>
      {!groups.length && <small>暂无分组专题</small>}
      <input
        aria-label="查找轮次"
        placeholder="查找会话、请求或回复"
        value={query}
        onChange={(e) => {
          search(e.target.value);
          save(key + 'query', e.target.value);
        }}
      />
      <details>
        <summary>预览产出 · {outputs.length}</summary>
        <ul aria-label="预览产出" style={{ maxHeight: 220, overflow: 'auto' }}>
          {outputs}
        </ul>
      </details>
      <details>
        <summary>引用列表 · {rows.length}</summary>
        <div role="group" aria-label="引用列表" style={{ maxHeight: 220, overflow: 'auto' }}>
          {rows.map((edge) => (
            <RecordPath key={edge.quote.id} {...{ edge, edges, locate }}>
              <Note name="引用批注" id={'edge.' + edge.quote.id} />
            </RecordPath>
          ))}
        </div>
      </details>
      <div className="pane-controls">
        <button onClick={() => resize(zoom - 0.25)}>缩小</button>
        <small>{Math.round(zoom * 100)}%</small>
        <button onClick={() => resize(zoom + 0.25)}>放大</button>
        <button
          onClick={() => {
            const el = viewport.current!;
            resize(Math.min(el.clientWidth / width, el.clientHeight / height));
            el.scrollTo(0, 0);
          }}
        >
          适应窗口
        </button>
        <button
          disabled={!byId.has(selected)}
          onClick={() => {
            const p = byId.get(selected)!;
            const el = viewport.current!;
            el.scrollTo((p.x + 80) * zoom - el.clientWidth / 2, (p.y + 26) * zoom - el.clientHeight / 2);
          }}
        >
          定位选中
        </button>
      </div>
      {!shown.length && <small>没有匹配的轮次</small>}
      <div
        role="group"
        aria-label="轮次画布"
        {...dropTurn(chats, preview)}
        tabIndex={0}
        ref={viewport}
        style={{
          height: large ? '65vh' : 180,
          overflow: 'auto',
          cursor: 'grab',
          border: '1px solid var(--line)',
        }}
        onScroll={(e) => {
          save(key + 'x', String(e.currentTarget.scrollLeft));
          save(key + 'y', String(e.currentTarget.scrollTop));
        }}
        onPointerDown={(e) => {
          if (!(e.target as Element).closest('button,line')) e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            e.currentTarget.scrollBy(-e.movementX, -e.movementY);
        }}
      >
        <div style={{ position: 'relative', width, height, zoom }}>
          <svg width={width} height={height} style={{ position: 'absolute' }}>
            {rows.map(({ quote }) => {
              const a = byId.get(quote.turnId),
                b = byId.get(quote.targetTurnId);
              if (!a || !b) return null;
              const highlight = line === quote.id || a.turn.id === selected || b.turn.id === selected;
              return (
                <line
                  key={quote.id}
                  x1={a.x + 80}
                  y1={a.y + 26}
                  x2={b.x + 80}
                  y2={b.y + 26}
                  stroke={highlight ? 'var(--accent)' : 'currentColor'}
                  strokeWidth={highlight ? 4 : 2}
                  opacity={highlight ? 1 : 0.25}
                  style={{ cursor: 'pointer' }}
                  onClick={() => pick(quote.id)}
                >
                  <title>
                    {a.title} → {b.title}
                  </title>
                </line>
              );
            })}
          </svg>
          {points.map(({ turn, title, x, y }) => (
            <button
              key={turn.id}
              {...dragTurn(turn.id)}
              {...results.target(turn.id)}
              title={title}
              aria-label={title}
              style={{
                position: 'absolute',
                left: x,
                top: y,
                width: 160,
                height: 52,
                overflow: 'hidden',
                outline: selected === turn.id ? '3px solid var(--accent)' : undefined,
              }}
              aria-pressed={selected === turn.id}
              onClick={() => selectTurn(turn.id)}
            >
              {points.length > 30
                ? (title.startsWith('外部材料') ? '外部材料 · ' : '') +
                  title.split(' · ').slice(-2).join(' · ')
                : title}
            </button>
          ))}
        </div>
      </div>
      {results.panel}
      {chats.map((branch) => {
        const from = branch.branchFrom;
        if (!from || !core.has(branch.id)) return null;
        const origin = chats.find((c) => c.id === from.id && c.turns[from.round - 1]?.id === from.turnId);
        return (
          <p key={branch.id}>
            分支起点 · {origin ? label(origin) : '原对话不可用'} · 第 {from.round} 轮 → {label(branch)}
          </p>
        );
      })}
      {findTurn(chats, cut) && (
        <GraphBranch key={cut} routing={routing} created={created} id={cut} close={() => preview('')} />
      )}
      {current && (
        <div>
          {label(current.source)} → {label(current.target)}
          <RecordPath key={line} edge={current} edges={edges} locate={locate} />
        </div>
      )}
      {active && (
        <div>
          <strong>{active.title}</strong>
          {node && (
            <div className="pane-controls">
              {node.turn.reply && !node.turn.interrupted && (
                <button onClick={() => draftRound(routing, chat.id, selected)}>引用整轮到草稿</button>
              )}
              <button onClick={() => preview(selected)}>预览分支</button>
            </div>
          )}
          <p>{active.turn.text}</p>
          {replies.map((s, i) => (
            <p key={i}>{s || '暂无回复'}</p>
          ))}
          {!replies.some((s) => /^结论[：:]\s*\S/m.test(s)) && <small>暂无明确结论</small>}
          <Note key={selected} name="节点批注" id={'node.' + selected} />
          {byId.has(selected) && (
            <div className="pane-controls">
              {['左', '右', '上', '下'].map((dir, i) => (
                <button
                  key={dir}
                  onClick={() => shift(i === 0 ? -20 : i === 1 ? 20 : 0, i === 2 ? -20 : i === 3 ? 20 : 0)}
                >
                  {dir}移节点
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Note({ name, id }: { name: string; id: string }) {
  return (
    <input
      aria-label={name}
      placeholder={name + ' · 仅本机展示'}
      defaultValue={read('graph.' + id)}
      onChange={(e) => save('graph.' + id, e.target.value)}
    />
  );
}
