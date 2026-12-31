// PROTOTYPE · 同一工作台，外层组合标签和两侧独立分栏能否兼顾查阅与输入？
// 只在内存里模拟会话。既有工作作为会话呈现，不设置阶段或独立工作入口。
import {
  useEffect,
  useState,
  useRef,
  useLayoutEffect,
  useId,
  type ReactNode,
  type CSSProperties,
} from 'react';
import './prototype-home.css';

const paths = {
  grid: 'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v5H3zM14 15h7v5h-7z',
  swap: 'M3 8h17l-4-4m5 12H4l4 4',
  columns: 'M3 4h18v16H3zM9 4v16M15 4v16',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
  edit: 'M12 4H6q-3 0-3 3v11q0 3 3 3h11q3 0 3-3v-6M19 2l3 3-11 11-4 1 1-4Z',
  search: 'M17 10.5a6.9 6.9 0 1 1-13.8 0 6.9 6.9 0 1 1 13.8 0ZM15 15.4l6 6',
  chat: 'M3 12a9 8.4 0 1 1 5 7.5L3 21l1.6-4.2A8 8 0 0 1 3 12Z',
  folder: 'M2.5 6q0-2 2-2H10l2.5 3h7q2 0 2 2v9q0 2-2 2h-15q-2 0-2-2ZM3 10h18',
  down: 'm6 9 6 6 6-6',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  up: 'M12 20V4m-7 7 7-7 7 7',
  plus: 'M12 4v16M4 12h16',
  x: 'M6 6l12 12M6 18 18 6',
  split: 'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1Zm8 0v16',
  preview: 'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM2 9h20M6 6.5h.2M9 6.5h.2',
  graph:
    'M12 7V4m0 3a2.5 2.5 0 1 1 .01 0M12 7v5M5 16v-4h14v4M5 21a2.5 2.5 0 1 1 .01 0M19 21a2.5 2.5 0 1 1 .01 0',
  branch: 'M6 16V3m0 18a2.5 2.5 0 1 0-.01 0M18 8a2.5 2.5 0 1 0-.01 0M18 8q0 7-7 7-4 0-5 3',
  more: 'M5 12h.2M12 12h.2M19 12h.2',
  file: 'M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6m-6 4h4',
  copy: 'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM16 5q0-2-2-2H5q-2 0-2 2v9q0 2 2 2',
  quote: 'M4 12h6V5H4v7q0 5 5 7M14 12h6V5h-6v7q0 5 5 7',
  pin: 'M12 2l10 10-3 1-3-1-4 5-1 3-7-7 3-1 5-4-1-3ZM7 17l-5 5',
  archive: 'M3 4h18v5H3zM5 9v11h14V9m-9 4h4',
  focus: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  restore: 'M9 4v5H4m16 0h-5V4M4 15h5v5m6 0v-5h5',
  tick: 'm4 12 5 5L20 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  link: 'm10 14 4-4m-6 1-3 3a4 4 0 0 0 6 6l3-3m-4-10 3-3a4 4 0 0 1 6 6l-3 3',
  compass: 'M21.5 12A9.5 9.5 0 1 1 2.5 12a9.5 9.5 0 1 1 19 0ZM16 8l-2 6-6 2 2-6Z',
  moon: 'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  minus: 'M5 12h14',
  detach: 'M14 4h6v6m0-6L10 14m0-10H5q-1 0-1 1v14q0 1 1 1h14q1 0 1-1v-5',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  boat: 'M3 14l9-4 9 4-3 5H6ZM6 12V7h12v5M10 7V4h4v3M2 21l4-2 6 2 6-2 4 2',
  map: 'M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2ZM9 3v15m6-12v15',
};
type Icon = keyof typeof paths;
function I({ n, s = 17 }: { n: Icon; s?: number }) {
  return (
    <svg
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={n === 'more' ? 3.3 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={paths[n]} />
    </svg>
  );
}
function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden>
      <path fill="#5061ed" d="M1 30 15 5Q18 0 21 5L35 30H24L18 18 11 30Z" />
      <path fill="#9aa7ff" d="m1 30 14-25q2-3 4-2l4 7-12 20Z" />
      <path fill="#3444b7" d="m14 30 6-10 6 10Z" />
    </svg>
  );
}
function Tool({
  icon,
  label,
  click,
  children,
  active = false,
}: {
  icon: Icon;
  label: string;
  click: () => void;
  children?: ReactNode;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={click}
      className={'ph-tool' + (active ? ' is-on' : '')}
    >
      <I n={icon} />
      {children}
    </button>
  );
}
function Coast() {
  const id = useId();
  return (
    <svg
      className="ph-sea"
      viewBox="0 0 800 192"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label="濑户内海，群岛、白色渡轮和海岬上的灯塔"
    >
      <defs>
        <linearGradient id={id + 'sky'} x2="0" y2="1">
          <stop stopColor="#92c6eb" />
          <stop offset=".58" stopColor="#ffefd5" />
          <stop offset="1" stopColor="#f6c097" />
        </linearGradient>
        <linearGradient id={id + 'sea'} x2=".1" y2="1">
          <stop stopColor="#76c3da" />
          <stop offset="1" stopColor="#2679ae" />
        </linearGradient>
        <filter id={id + 'paper'}>
          <feTurbulence baseFrequency=".63" numOctaves="3" stitchTiles="stitch" />
        </filter>
      </defs>
      <path fill={'url(#' + id + 'sky)'} d="M0 0h800v192H0z" />
      <circle cx="335" cy="74" r="36" fill="#fffbdf" />
      <path
        fill="#fff"
        opacity=".64"
        d="M42 51q43-6 51-4 11-9 40-10 24-20 54 2 28-1 33 8l80 4Zm360 18 38-3q15-12 50-9 27-7 40 3l85 9Z"
      />
      <path
        fill="#a4bdcf"
        d="M0 100q62-39 117-13t83 6q43-18 72 1 34 0 40 11 37-13 55-8 54-9 114-24t117 13l202-42v79H0Z"
      />
      <path
        fill="#709ab8"
        d="M0 70Q50 54 75 72T133 91L202 109l79 5v7H0ZM380 118q77-29 97-22t50-7q27-18 66-6t76-20L800 92v31Z"
      />
      <path fill="#3e789e" d="M0 91Q48 78 111 103L230 120H0ZM521 121q23-9 45-10 103-58 139-29l95-12v51Z" />
      <path fill={'url(#' + id + 'sea)'} d="M0 120h800v72H0z" />
      {Array.from({ length: 86 }, (_, i) => (
        <path
          key={i}
          stroke={i % 2 ? '#e5f2ea' : '#94e4f0'}
          opacity={i % 3 === 0 ? 0.8 : 0.43}
          d={'M' + ((i * 733) % 800) + ' ' + (122 + ((i * 31) % 72)) + 'h' + (3 + ((i * 7) % 61))}
        />
      ))}
      {Array.from({ length: 29 }, (_, i) => (
        <path
          key={i}
          stroke="#fff6d3"
          opacity=".9"
          strokeWidth="1.45"
          d={'M' + (295 + ((i * 17) % 66)) + ' ' + (122 + i * 2.5) + 'h' + (6 + ((i * 7) % 30))}
        />
      ))}
      <path
        d="M217 31q11-4 16 4 2-7 15-8m8 14q9-2 12 4 2-5 9-7m144 10q9 0 12 5 2-6 12-7"
        stroke="#395f80"
        strokeWidth="1.8"
        fill="none"
      />
      <g transform="translate(416 124)">
        <path d="M-117 31 9 25l36 3Z" fill="#e7fbfb" />
        <path d="M0 17h95l-12 10H10Z" fill="#193957" />
        <path fill="white" d="M4 17V9h12V2h47v4h14v11Z" />
        <path d="M1 19h90M11 8h62" stroke="#f97441" strokeWidth="2.5" />
        <path d="M12 13h59M34 5h24" stroke="#30567c" strokeDasharray="4 2" strokeWidth="3" />
        <path d="M23 2v-7h7v7" fill="#d8432e" />
        <path d="M50 2v-10" stroke="#223f60" />
      </g>
      <path fill="#244f68" d="M0 116l55 13 57 34 86 29H0ZM569 192l19-19 42-7 39-28 131-29v83Z" />
      <path
        fill="#338274"
        d="M608 166q-6-15 21-16-11-15 26-10 7-21 40-13 12-17 38-14l67-18v62ZM0 119q20-18 48 9 22-6 38 19l45 23L0 152Z"
      />
      <g transform="translate(679 68)">
        <path d="M0 4h12l7 66H-8Z" fill="#fff6dd" />
        <path d="M7 5h5l7 65H6Z" fill="#b0c6d1" />
        <path d="M-5 6h22V1H-5Zm5-5v-10h12V1Zm-5-10 11-8 11 8Z" fill="#cb5031" />
        <path fill="#fff4bc" d="M3-7h6v6H3Z" />
        <path d="M6-17v-6M0 18h3m-3 12h3M0 46h3" stroke="#244363" strokeWidth="2.5" />
        <path d="M12 54h36v15H12Z" fill="#fff3d7" />
        <path fill="#e8663e" d="m9 55 9-8h27l7 8Z" />
      </g>
      <path
        fill="#123e51"
        d="M0 132q26-2 40 12 19-5 51 21 10 0 41 27H0ZM624 192q30-35 53-31 9-19 33-13 21-38 45-27 9-13 45-18v89Z"
      />
      <g fill="#163e4b">
        <path d="M38 153Q68 94 29 48l9 2q38 56 10 104L84 96l4 2-34 63ZM788 145l-3-67-33-22 3-3 32 17 13-27v100Z" />
        <path d="M0 17q28-10 33 8 19-9 45 13l-21 8 26 13-77 5L0 57Zm33 75q28-17 39-10 19-20 45 1l29 10-47 2q-17 16-66-3ZM800 30q-17-9-29-1-30-7-46 13l-20 5 23 6 56 3 16-7Zm0 52q-45-22-70 7l31 7 39-3Z" />
      </g>
      <path filter={'url(#' + id + 'paper)'} opacity=".105" d="M0 0h800v192H0z" />
    </svg>
  );
}

type Ref = { id: string; text: string };
type Msg = { q: string; a: string; refs?: Ref[]; file?: string };
type Chat = {
  id: string;
  project: string;
  name: string;
  parent?: string;
  history: Msg[];
  draft: string;
  refs: Ref[];
  archived?: boolean;
  files: string[];
  unread: string[];
  pin?: boolean;
  doc?: string;
  pages: string[];
  pins: string[];
  view: 'chat' | 'preview' | 'graph';
  together: boolean;
  balance: number;
  positions: Record<string, number>;
  graphState?: { scale: number; pt: number[]; choice?: Ref };
  lastExtra?: 'graph' | 'preview';
  scroll?: number;
  caret?: number;
};
const trip = '濑户内海旅行',
  club = '周末读书会',
  dev = '商城改版';
const ferry = '直岛航线每天早上 8 点公布当天的运行情况。停航可以全额退票，无需改签。';
const stay = '第 2、3 晚都住在高松站附近，步行到港口只要 10 分钟。';
const backup = '上午去栗林公园，午后逛北滨仓库。傍晚沿着高松港散步，回来还赶得上晚饭。';
const main = '如果第 3 天去直岛的船停航了，后面的行程也要改吗？';
function chat(
  id: string,
  project: string,
  name: string,
  q = '',
  a = '',
  parent?: string,
  files: string[] = [],
): Chat {
  return {
    id,
    project,
    name,
    parent,
    history: q ? [{ q, a }] : [],
    draft: '',
    refs: [],
    files,
    unread: [...files],
    pages: [],
    pins: [],
    view: 'chat',
    together: false,
    balance: 50,
    positions: {},
  };
}
function examples() {
  const home = chat(
    'trip',
    trip,
    '七天行程',
    main,
    '只要调整第 3 天，后面四天可以照旧。\n当晚的酒店就在高松，不用退订。早上 8 点看船公司公告，再决定走哪条路线。',
    undefined,
    ['濑户内海 · 七日行程', '高松住宿清单'],
  );
  home.history[0]!.refs = [
    { id: 'boat', text: ferry },
    { id: 'stay', text: stay },
  ];
  home.history[0]!.file = home.files[0];
  const boat = chat(
    'boat',
    trip,
    '船票退改',
    '直岛的船什么时候能确定开不开？如果停航了，船票怎么办？',
    ferry,
    'trip',
  );
  boat.history[0]!.refs = [{ id: 'port', text: '高松港当天的客轮公告最晚在 08:00 更新。' }];
  const book = chat(
    'book',
    club,
    '周末换书会邀请函',
    '帮我写一封换书会邀请函，语气轻松一点。',
    '这个周六，把书架上那本想分享的书带来吧。我们在图书馆二楼见，聊聊它，也给自己挑一本新的。\n下午两点开始，四点结束。想来的朋友，周五前告诉我一声。',
    undefined,
    ['换书会邀请函 · 第二版'],
  );
  book.history[0]!.file = book.files[0];
  book.unread = [];
  const release = chat(
    'release',
    dev,
    '发布评审',
    '新的结算服务可以发布吗？',
    '建议暂缓发布。新订单已经通过检查，旧订单的回放仍有一个问题，需要先核对请求标识。',
  );
  const ledger = chat(
    'ledger',
    dev,
    '账本核对',
    '请核对旧订单的回放情况。',
    '旧订单缺少请求标识，回放仍然失败。',
    'release',
  );
  release.history[0]!.refs = [{ id: ledger.id, text: ledger.history[0]!.a }];
  const screen =
    new URLSearchParams(location.search).get('layout') === 'four' ? Math.max(innerWidth, 1200) : innerWidth;
  // 示例首次打开后，窗口尺寸变化不替人切换视图。
  if (screen >= 1200) preview(home, home.files[0]!);
  home.balance = 53;
  if (screen >= 930) {
    boat.view = 'graph';
    boat.together = true;
    boat.balance = 51;
  }
  release.view = 'graph';
  release.together = true;
  return [
    home,
    boat,
    chat('stay', trip, '住宿安排', '去直岛那晚住在哪里？', stay, 'trip'),
    chat('port', trip, '高松港交通', '港口的公告几点更新？', boat.history[0]!.refs[0]!.text),
    book,
    chat(
      'budget',
      club,
      '场地与预算',
      '按最新报价，20 个人怎么分摊？',
      '场地费 950 元，加上交通费 200 元，合计 1,150 元。每人 57.50 元，比原来多 7.50 元。',
    ),
    release,
    ledger,
  ];
}
function preview(c: Chat, name: string) {
  if (!c.pages.includes(name)) c.pages.push(name);
  c.doc = name;
  c.unread = c.unread.filter((f) => f !== name);
  if (c.view === 'chat') c.together = true;
  c.view = 'preview';
  c.lastExtra = 'preview';
}
const variants = ['A', 'B', 'C'] as const;
type V = (typeof variants)[number];
function PrototypeSwitcher({ mode, change }: { mode: V; change: (v: V) => void }) {
  const [mini, setMini] = useState(false);
  const step = (d: number) => change(variants[(variants.indexOf(mode) + 3 + d) % 3]!);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        (e.target as HTMLElement).closest(
          'input,textarea,select,[contenteditable],[role=slider],[role=separator],dialog',
        )
      )
        return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        step(e.key === 'ArrowRight' ? 1 : -1);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  return (
    <div className={'ph-switch' + (mini ? ' tiny' : '')} aria-label="原型方案">
      {!mini && <Tool icon="left" label="上一版" click={() => step(-1)} />}
      <button title="展开或收起方案切换" onClick={() => setMini(!mini)}>
        {mini ? (
          mode
        ) : (
          <>
            <small>原型</small>
            {mode} · {{ A: '单会话', B: '双会话', C: '对话与图' }[mode]}
          </>
        )}
      </button>
      {!mini && <Tool icon="right" label="下一版" click={() => step(1)} />}
    </div>
  );
}
type Menu = { x: number; y: number; items: [string, () => void, Icon?][]; title?: string };
type Pop = { id: string; other?: string; text: string; x: number; y: number };
function Divider({ value, resize, label }: { value: number; resize: (v: number) => void; label: string }) {
  function step(v: number) {
    resize(Math.max(31, Math.min(69, v)));
  }
  return (
    <div
      className="ph-divider"
      tabIndex={0}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={31}
      aria-valuemax={69}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          step(value + (e.key === 'ArrowLeft' ? -3 : 3));
        }
      }}
      onDoubleClick={() => resize(50)}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          const r = e.currentTarget.parentElement!.getBoundingClientRect();
          step(((e.clientX - r.x) / r.width) * 100);
        }
      }}
    />
  );
}
function Graph({
  list,
  root,
  open,
  inspect,
}: {
  list: Chat[];
  root: Chat;
  open: (id: string) => void;
  inspect: (r: Ref) => void;
}) {
  const [scale, zoom] = useState(root.graphState?.scale ?? 1),
    [pt, move] = useState(root.graphState?.pt ?? [0, 0]),
    [choice, pick] = useState<Ref | undefined>(root.graphState?.choice);
  useLayoutEffect(() => {
    root.graphState = { scale, pt, choice };
  }, [root, scale, pt, choice]);
  const [mapWidth, setWidth] = useState(600);
  const compact = mapWidth < 500,
    mini = mapWidth < 240;
  const graphElement = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const obs = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    obs.observe(graphElement.current!);
    return () => obs.disconnect();
  }, []);
  const edges = list.flatMap((t) =>
    t.history.flatMap((m) => (m.refs || []).filter((r) => r.id !== t.id).map((r) => ({ ...r, to: t.id }))),
  );
  const ids = new Set([root.id]);
  for (let i = 0; i < list.length; i++)
    for (const r of edges)
      if (ids.has(r.id) || ids.has(r.to)) {
        ids.add(r.id);
        ids.add(r.to);
      }
  const nodes = list.filter((c) => ids.has(c.id));
  const levels = new Map<string, number>([[root.id, 0]]);
  for (let i = 0; i < nodes.length; i++)
    for (const e of edges) {
      if (levels.has(e.to) && !levels.has(e.id)) levels.set(e.id, levels.get(e.to)! - 1);
      if (levels.has(e.id) && !levels.has(e.to)) levels.set(e.to, levels.get(e.id)! + 1);
    }
  const lo = Math.min(...levels.values()),
    hi = Math.max(...levels.values());
  const points = nodes.map((c) => {
    const l = levels.get(c.id)!;
    const row = nodes.filter((a) => levels.get(a.id) === l);
    return {
      c,
      x: 360 + (row.indexOf(c) - (row.length - 1) / 2) * (mini ? 140 : compact ? 178 : 305),
      y: 235 + (l - (lo + hi) / 2) * (compact ? 205 : 158),
    };
  });
  const maxRow = Math.max(...points.map((p) => Math.abs(p.x - 360)));
  const w = compact ? Math.max(210, 2 * maxRow + (mini ? 153 : 200)) : Math.max(720, 2 * maxRow + 295),
    h = Math.max(460, (compact ? 205 : 160) * (hi - lo + 1));
  const card = mini ? 128 : compact ? 163 : 240;
  const sel = edges.find(
    (e) =>
      e === choice ||
      (choice && choice.id === e.id && choice.text === e.text && e.to === (choice as typeof e).to),
  );
  return (
    <div className="ph-graph" ref={graphElement}>
      <div className="ph-canvas-head">
        <b>工作图</b>
        <span>
          {nodes.length} 条会话 · {edges.filter((e) => ids.has(e.id)).length} 次引用
        </span>
      </div>
      <svg
        className="ph-net"
        viewBox={[360 - w / 2, 235 - h / 2, w, h].join(' ')}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            move([
              pt[0]! + (e.movementX * w) / e.currentTarget.clientWidth,
              pt[1]! + (e.movementY * w) / e.currentTarget.clientWidth,
            ]);
        }}
      >
        <g
          transform={
            'translate(' + pt.join(' ') + ') translate(360 235) scale(' + scale + ') translate(-360 -235)'
          }
        >
          {edges.map((r, i) => {
            const a = points.find((p) => p.c.id === r.id),
              b = points.find((p) => p.c.id === r.to);
            if (!a || !b) return null;
            const dy = b.y > a.y ? 1 : -1,
              y = (a.y + b.y) / 2,
              x = (a.x + b.x) / 2;
            const offset = edges.slice(0, i).filter((e) => e.id === r.id && e.to === r.to).length * 70;
            const d =
              'M' +
              a.x +
              ' ' +
              (a.y + 40 * dy) +
              ' C' +
              a.x +
              ' ' +
              y +
              ' ' +
              b.x +
              ' ' +
              y +
              ' ' +
              b.x +
              ' ' +
              (b.y - 41 * dy);
            return (
              <g
                key={i}
                onClick={() => pick(r)}
                role="button"
                tabIndex={0}
                aria-label={'引用自' + a.c.name}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') pick(r);
                }}
                className="ph-wire"
                stroke={sel === r ? '#4759f6' : '#939fc5'}
              >
                <path d={d} strokeWidth="16" stroke="transparent" fill="none" />
                <path d={d} strokeWidth="2" fill="none" />
                <path
                  d={'M' + (b.x - 5) + ' ' + (b.y - 49 * dy) + 'l5 ' + 7 * dy + ' 5 ' + -7 * dy}
                  strokeWidth="2"
                  fill="none"
                />
                <rect x={x - 29 + offset} y={y - 13} rx="13" width="58" height="26" fill="var(--paper)" />
                <text
                  x={x + offset}
                  y={y + 5}
                  fontSize="14"
                  textAnchor="middle"
                  stroke="none"
                  fill="var(--ink)"
                >
                  引用
                </text>
              </g>
            );
          })}
          {points.map(({ c, x, y }) => (
            <g
              key={c.id}
              transform={'translate(' + (x - card / 2) + ' ' + (y - 40) + ')'}
              role="button"
              aria-label={c.name}
              tabIndex={0}
              onClick={() => open(c.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') open(c.id);
              }}
              className="ph-node"
            >
              <rect
                width={card}
                height="80"
                rx="15"
                fill={root === c ? 'var(--tint)' : 'var(--paper)'}
                stroke={c === root ? 'var(--blue)' : 'var(--line)'}
                strokeWidth="2"
              />
              <text
                x={mini ? 10 : 16}
                y={mini ? 47 : 31}
                fontWeight="600"
                fontSize={mini ? 19 : 18}
                fill="var(--ink)"
              >
                {c.name.slice(0, mini ? 5 : compact ? 7 : 11)}
              </text>
              <text
                style={{ display: mini ? 'none' : undefined }}
                x="16"
                y="58"
                fontSize="14"
                fill="var(--muted)"
              >
                {c.history.at(-1)?.a.slice(0, compact ? 8 : 14) || '尚无回复'}
                {(c.history.at(-1)?.a.length || 0) > (compact ? 8 : 14) ? '…' : ''}
              </text>
            </g>
          ))}
        </g>
      </svg>
      {sel && (
        <aside className="ph-fact">
          <div>
            <b>
              {list.find((a) => a.id === sel.id)?.name} → {list.find((a) => a.id === sel.to)?.name}
            </b>
            <Tool icon="x" label="关闭详情" click={() => pick(undefined)} />
          </div>
          <p>{sel.text}</p>
          <button onClick={() => inspect(sel)}>
            定位原文 <I n="arrow" />
          </button>
          <button onClick={() => open(sel.to)}>查看去向</button>
        </aside>
      )}
      <div className="ph-zoom">
        <Tool icon="minus" label="缩小" click={() => zoom(Math.max(0.55, scale - 0.15))} />
        <button
          onClick={() => {
            zoom(1);
            move([0, 0]);
          }}
        >
          {Math.round(100 * scale)}%
        </button>
        <Tool icon="plus" label="放大" click={() => zoom(Math.min(2, scale + 0.15))} />
      </div>
    </div>
  );
}

type Tab = { left: string; right?: string; ratio?: number; last?: string };
const starters: Record<V, string> = { A: 'book', B: 'trip', C: 'release' };
function without(tabs: Tab[], id: string): Tab[] {
  return tabs.flatMap((t) =>
    t.left === id ? (t.right ? [{ left: t.right }] : []) : t.right === id ? [{ left: t.left }] : [t],
  );
}
const pair = (tab: Tab) => [tab.left, tab.right].filter(Boolean) as string[];
export function PrototypeHome({ projects }: { projects: string[] }) {
  const variant = new URLSearchParams(location.search).get('variant');
  const initial = variants.find((v) => v === variant) ?? 'B';
  const [mode, setMode] = useState<V>(initial);
  const [data, setData] = useState(examples);
  const [tabs, setTabs] = useState<Tab[]>([
      {
        left: 'trip',
        right: 'boat',
        ratio:
          innerWidth >= 930 &&
          innerWidth < 1200 &&
          new URLSearchParams(location.search).get('layout') !== 'four'
            ? 41
            : 50,
      },
      { left: 'book' },
      { left: 'release' },
    ]),
    [at, index] = useState(initial === 'B' ? 0 : initial === 'A' ? 1 : 2);
  const [focus, focusOn] = useState(''),
    [rail, sidebar] = useState(innerWidth >= 1420 || (initial !== 'B' && innerWidth >= 920));
  const [small, narrow] = useState(innerWidth < 920),
    [dark, theme] = useState(false);
  const [closed, toggle] = useState([club, dev]),
    [archive, archives] = useState(false);
  const [menu, popup] = useState<Menu>(),
    [selection, select] = useState<Pop>(),
    [find, search] = useState(false),
    [term, filter] = useState('');
  const [hint, tell] = useState('');
  const [highlight, locate] = useState<Ref>();
  const [drop, showDrop] = useState('');
  const [drag, dragging] = useState('');
  const [dragTab, setDragTab] = useState<number>();
  const btn = useRef<HTMLElement | null>(null),
    time = useRef(0);
  const lookup = (id: string) => data.find((d) => d.id === id)!;
  const tab = tabs[at],
    first = tab ? lookup(tab.left) : undefined;
  const beside = tab?.right;
  const shown = focus ? [focus] : tab ? pair(tab) : [];
  const four = !!first && !!beside && first.together && lookup(beside).together;
  const current = [...new Set([...data.map((c) => c.project), ...projects])];
  const refresh = () => {
    setData([...data]);
  };
  function notify(s: string) {
    tell(s);
    clearTimeout(time.current);
    time.current = window.setTimeout(() => tell(''), 2700);
  }
  function pop(items: Menu['items'], title?: string) {
    const el = document.activeElement as HTMLElement;
    btn.current = el;
    const b = el.getBoundingClientRect();
    popup({
      x: Math.max(8, Math.min(innerWidth - 268, b.left)),
      y: Math.max(8, Math.min(innerHeight - (items.length * 40 + 60), b.bottom + 6)),
      items,
      title,
    });
    select(undefined);
  }
  function change(v: V) {
    const u = new URL(location.href);
    u.searchParams.set('variant', v);
    history.replaceState(null, '', u);
    setMode(v);
    const target = lookup(starters[v]);
    target.archived = false;
    open(target.id);
  }
  function restoreInput(id?: string) {
    if (!id) return;
    requestAnimationFrame(() => {
      const field = document.getElementById('write-' + id) as HTMLTextAreaElement | null;
      if (!field) return;
      const pos = lookup(id).caret ?? field.value.length;
      field.focus({ preventScroll: true });
      field.setSelectionRange(pos, pos);
    });
  }
  function choose(i: number, next = tabs) {
    const t = next[i];
    index(i);
    focusOn('');
    select(undefined);
    locate(undefined);
    if (small) sidebar(false);
    if (t) {
      const names = pair(t);
      toggle((old) =>
        old.filter((k) => !names.some((id) => lookup(id)?.project === k || lookup(id)?.parent === k)),
      );
      const v = variants.find((key) => names.includes(starters[key]));
      if (v) setMode(v);
      restoreInput(t.last);
    }
  }
  useLayoutEffect(() => {
    document.querySelector('.ph-tabs .is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [at, tabs.length, beside]);
  function combine(id: string, left = false) {
    if (!tab || tab.right || tab.left === id || !lookup(id) || lookup(id).archived) return;
    const next = without(tabs, id);
    const i = next.findIndex((t) => t.left === tab.left);
    next[i] = left ? { left: id, right: tab.left } : { left: tab.left, right: id };
    setTabs(next);
    choose(i, next);
  }
  function open(id: string, side = false) {
    const exists = tabs.findIndex((t) => pair(t).includes(id));
    if (side && tab && !beside && id !== tab.left) combine(id);
    else if (exists >= 0) choose(exists);
    else {
      const next = [...tabs, { left: id }];
      setTabs(next);
      choose(next.length - 1, next);
    }
    search(false);
    filter('');
    archives(false);
  }
  function closeTab(i: number) {
    const next = tabs.filter((_, j) => i !== j);
    setTabs(next);
    if (at === i) choose(Math.max(0, Math.min(i, next.length - 1)), next);
    else if (i < at) index(at - 1);
  }
  function detach(id: string) {
    if (!tab || !beside) return;
    const keep = id === tab.left ? beside : tab.left;
    const next = tabs.flatMap((t, i) => (i === at ? [{ left: keep }, { left: id }] : [t]));
    setTabs(next);
    choose(at, next);
  }
  function swap() {
    if (!tab || !beside) return;
    setTabs(
      tabs.map((t) => (t === tab ? { ...t, left: beside, right: t.left, ratio: 100 - (t.ratio ?? 50) } : t)),
    );
  }
  function arrange() {
    if (!first || !beside) return;
    for (const c of [first, lookup(beside)]) {
      if (four) {
        c.view = 'chat';
        c.together = false;
        continue;
      }
      if (c.view === 'chat') {
        if (c.doc || c.files.length) preview(c, c.doc || c.files[0]!);
        else c.view = 'graph';
      }
      c.together = true;
    }
    if (!four && innerWidth < 1420) sidebar(false);
    if (tab && !four) tab.ratio = 50;
    focusOn('');
    refresh();
  }
  function focusPane(id: string) {
    if (focus) {
      focusOn('');
      restoreInput(tab?.last);
    } else focusOn(id);
  }
  function fresh(project = first?.project ?? trip, parent?: string, from?: Chat) {
    const n = chat(crypto.randomUUID(), project, from ? from.name + ' · 分支' : '新对话', '', '', parent);
    if (from) n.history = structuredClone(from.history);
    data.push(n);
    refresh();
    open(n.id);
    toggle((old) => old.filter((v) => v !== project && v !== parent));
    requestAnimationFrame(() => document.getElementById('write-' + n.id)?.focus());
  }
  function inspect(r: Ref) {
    if (!shown.includes(r.id)) open(r.id, !beside);
    const c = lookup(r.id);
    if (c.view !== 'chat') c.together = true;
    refresh();
    locate(r);
    requestAnimationFrame(() =>
      document
        .getElementById('post-' + r.id)
        ?.querySelector('mark')
        ?.scrollIntoView({ block: 'center' }),
    );
  }
  function quote(r: Ref, id: string) {
    const c = lookup(id);
    c.refs.push({ id: r.id, text: r.text });
    refresh();
    select(undefined);
    if (c.view !== 'chat') c.together = true;
    if (!shown.includes(id)) open(id, true);
    requestAnimationFrame(() => {
      const field = document.getElementById('write-' + id) as HTMLTextAreaElement | null;
      field?.focus();
      field?.setSelectionRange(c.caret ?? c.draft.length, c.caret ?? c.draft.length);
    });
  }
  function chooser(id: string, action: (other: string) => void, title: string) {
    pop(
      data.filter((c) => c.id !== id && !c.archived).map((c) => [c.name, () => action(c.id), 'chat']),
      title,
    );
  }
  function send(c: Chat) {
    if (!c.draft.trim() && !c.refs.length) return;
    const q = c.draft.trim(),
      refs = c.refs;
    if (!c.history.length) c.name = q.slice(0, 16) || '引用讨论';
    const add = c.id === 'trip' && /备选|改|更新|行程|方案|高松/.test(q);
    const file = add ? '高松一日 · 备选路线' : undefined;
    if (file && !c.files.includes(file)) {
      c.files.unshift(file);
      c.unread.push(file);
    }
    c.history.push({
      q,
      a: add
        ? backup
        : refs.length
          ? '已在这条对话里保留你选的内容，可以点出处回到原文。'
          : '已在这条对话里记下。原型只演示交互，没有调用助手或执行操作。',
      refs,
      file,
    });
    c.draft = '';
    c.refs = [];
    c.caret = 0;
    c.scroll = 1e6;
    refresh();
    locate(undefined);
    requestAnimationFrame(() => {
      const box = document.getElementById('post-' + c.id);
      if (box) box.scrollTop = box.scrollHeight;
    });
  }
  function options(c: Chat) {
    pop(
      [
        ...(beside && shown.includes(c.id)
          ? [['拆为独立标签', () => detach(c.id), 'detach'] as Menu['items'][number]]
          : !beside && tab && !c.archived
            ? [
                [
                  '在旁边打开',
                  () =>
                    c.id === tab.left ? chooser(c.id, (id) => open(id, true), '并排查看') : open(c.id, true),
                  'split',
                ] as Menu['items'][number],
              ]
            : []),
        ['新建子会话', () => fresh(c.project, c.id), 'branch'],
        [
          c.pin ? '取消置顶' : '置顶会话',
          () => {
            c.pin = !c.pin;
            refresh();
          },
          'pin',
        ],
        [
          c.archived ? '恢复会话' : '归档会话',
          () => {
            c.archived = !c.archived;
            refresh();
            if (c.archived) {
              const next = without(tabs, c.id);
              setTabs(next);
              choose(Math.max(0, Math.min(at, next.length - 1)), next);
            }
            notify(c.archived ? '已移到归档' : '已恢复到项目');
          },
          'archive',
        ],
      ],
      c.name,
    );
  }
  useEffect(() => {
    const size = () => {
      narrow(innerWidth < 920);
      if (innerWidth < 920) sidebar(false);
    };
    window.addEventListener('resize', size);
    document.title = 'AWOS · 会话工作台原型';
    return () => window.removeEventListener('resize', size);
  }, []);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (selection && e.key === 'Tab' && !(e.target as HTMLElement).closest('.ph-float')) {
        e.preventDefault();
        document.querySelector<HTMLButtonElement>('.ph-float button')?.focus();
        return;
      }
      if (e.key === 'Escape') {
        if (menu) {
          popup(undefined);
          btn.current?.focus();
        } else if (find) search(false);
        else if (selection) select(undefined);
        else if (focus) focusPane(focus);
        else if (small && rail) sidebar(false);
        else if (tab) {
          const which = (e.target as HTMLElement).closest('.ph-pane')?.id.slice(3);
          const c = lookup(which || tab.left);
          if (c) {
            c.view = 'chat';
            c.together = false;
            refresh();
          }
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        search(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        fresh();
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });
  useEffect(() => {
    if (menu) document.querySelector<HTMLButtonElement>('.ph-menu button')?.focus();
  }, [menu]);
  function row(c: Chat, depth = 0): ReactNode {
    const kids = data.filter((t) => !t.archived && t.parent === c.id);
    const folded = closed.includes(c.id);
    return (
      <div key={c.id}>
        <div
          className={'ph-row' + (shown.includes(c.id) ? ' is-on' : '')}
          style={{ paddingLeft: depth * 15 + 3 }}
          draggable={!archive}
          onDragStart={(e) => startDrag(e, c.id)}
          onDragEnd={endDrag}
        >
          {kids.length && !archive ? (
            <Tool
              icon={folded ? 'right' : 'down'}
              label={folded ? '展开子会话' : '收起子会话'}
              click={() => fold(c.id)}
            />
          ) : (
            <i />
          )}
          <button
            onClick={() => {
              if (archive) {
                c.archived = false;
                refresh();
              }
              open(c.id);
            }}
            title={archive ? '恢复并打开' : c.name}
          >
            <span>{c.name}</span>
            {c.draft && <em>草稿</em>}
            {!!kids.length && <small>{kids.length}</small>}
          </button>
          {tab && !beside && !archive && c.id !== tab.left && (
            <button
              className="ph-tool ph-beside"
              aria-label={'在旁边打开' + c.name}
              title="在旁边打开"
              onClick={() => open(c.id, true)}
            >
              <I n="split" s={15} />
            </button>
          )}
          <Tool icon="more" label={'管理' + c.name} click={() => options(c)} />
        </div>
        {!folded && !archive && kids.length > 0 && (
          <div className="ph-kids">{kids.map((k) => row(k, depth + 1))}</div>
        )}
      </div>
    );
  }
  function fold(k: string) {
    toggle(closed.includes(k) ? closed.filter((v) => v !== k) : [...closed, k]);
  }
  const side = (
    <nav className="ph-side">
      <div className="ph-logo">
        <Mark size={29} />
        {rail && (
          <>
            <strong>AWOS</strong>
            <Tool icon="panel" label="收起侧栏" click={() => sidebar(false)} />
          </>
        )}
      </div>
      {!rail && <Tool icon="panel" label="展开项目" click={() => sidebar(true)} />}
      <button title="新对话" className="ph-new" onClick={() => fresh()}>
        <I n="edit" s={18} />
        {rail && (
          <>
            新对话<kbd>Ctrl ⇧ O</kbd>
          </>
        )}
      </button>
      <button title="搜索会话" onClick={() => search(true)}>
        <I n="search" s={18} />
        {rail && (
          <>
            搜索<kbd>Ctrl K</kbd>
          </>
        )}
      </button>
      {rail ? (
        <div className="ph-projects">
          {archive ? (
            <>
              <div className="ph-label">
                已归档
                <Tool icon="x" label="返回" click={() => archives(false)} />
              </div>
              {data.filter((c) => c.archived).map((c) => row(c))}
              {!data.some((c) => c.archived) && <p>暂无归档会话</p>}
            </>
          ) : (
            <>
              {data.some((c) => c.pin && !c.archived) && (
                <>
                  <div className="ph-label">置顶</div>
                  {data.filter((c) => c.pin && !c.archived).map((c) => row(c))}
                </>
              )}
              <div className="ph-label">
                项目
                <Tool
                  icon="plus"
                  label="新建项目"
                  click={() => {
                    const name = prompt('项目名称')?.trim();
                    if (name) fresh(name);
                  }}
                />
              </div>
              {current.map((p) => (
                <div key={p} className="ph-group">
                  <div className="ph-project">
                    <button onClick={() => fold(p)}>
                      <I n="folder" s={18} />
                      <strong>{p}</strong>
                      <I n={closed.includes(p) ? 'right' : 'down'} s={14} />
                    </button>
                    <Tool icon="plus" label={'在' + p + '新建对话'} click={() => fresh(p)} />
                  </div>
                  {!closed.includes(p) &&
                    data
                      .filter(
                        (d) => d.project === p && !d.archived && (!d.parent || lookup(d.parent)?.archived),
                      )
                      .map((c) => row(c))}
                </div>
              ))}
              <div className="ph-label">最近</div>
              {data
                .filter((c) => !c.archived && ['book', 'release', 'budget'].includes(c.id))
                .map((c) => (
                  <button
                    className="ph-recent"
                    key={c.id}
                    onClick={() => open(c.id)}
                    draggable
                    onDragStart={(e) => startDrag(e, c.id)}
                    onDragEnd={endDrag}
                  >
                    <I n="chat" s={15} />
                    {c.name}
                  </button>
                ))}
            </>
          )}
        </div>
      ) : (
        <div style={{ flex: 1 }} />
      )}
      <button
        title="已归档"
        onClick={() => {
          sidebar(true);
          archives(!archive || !rail);
        }}
      >
        <I n="archive" />
        {rail && '已归档'}
      </button>
      <div className="ph-account">
        {rail && (
          <>
            <span>我</span>个人空间
          </>
        )}
        <Tool
          icon={dark ? 'sun' : 'moon'}
          label={dark ? '浅色外观' : '深色外观'}
          click={() => theme(!dark)}
        />
      </div>
    </nav>
  );
  function startDrag(e: React.DragEvent, id: string) {
    e.dataTransfer.setData('text/awos', id);
    e.dataTransfer.effectAllowed = 'move';
    dragging(id);
  }
  function endDrag() {
    dragging('');
    setDragTab(undefined);
    showDrop('');
  }
  function reorder(i: number) {
    if (dragTab === undefined || dragTab === i || !tab) return;
    const next = tabs.slice();
    next.splice(i, 0, ...next.splice(dragTab, 1));
    setTabs(next);
    index(next.indexOf(tab));
  }
  function draw(c: Chat, other?: string) {
    return (
      <Pane
        key={c.id}
        {...{
          c,
          lookup,
          other,
          refresh,
          send,
          pop,
          quote,
          select,
          inspect,
          highlight,
          notify,
          current,
          options,
        }}
        map={
          <Graph
            list={data}
            root={c}
            open={(id) => {
              if (id === c.id) {
                c.together = true;
                refresh();
              } else open(id);
            }}
            inspect={inspect}
          />
        }
        fork={(m) =>
          fresh(c.project, undefined, { ...c, history: c.history.slice(0, c.history.indexOf(m) + 1) })
        }
        otherQuote={(r) =>
          r.id
            ? chooser(c.id, (id) => quote(r, id), '引用到会话')
            : chooser(
                c.id,
                (id) => {
                  const m = lookup(id).history.at(-1);
                  if (m) quote({ id, text: m.a }, c.id);
                  else notify('该会话暂无回复');
                },
                '选择要引用的最新回复',
              )
        }
        paired={!!beside}
        detach={() => detach(c.id)}
        focused={focus === c.id}
        focus={() => focusPane(c.id)}
      />
    );
  }
  const cells = { '--ratio': (tab?.ratio ?? 50) + '%' } as CSSProperties;
  return (
    <div
      className={'ph ' + (dark ? 'ph-dark ' : '') + (rail ? 'wide' : 'slim')}
      onPointerDown={(e) => {
        if (!(e.target as HTMLElement).closest('.ph-float')) select(undefined);
      }}
    >
      {rail && small && <button className="ph-veil" aria-label="隐藏侧栏" onClick={() => sidebar(false)} />}
      {side}
      <div
        className={'ph-stage' + (variant ? ' ph-study' : '')}
        onFocusCapture={(e) => {
          if (tab && e.target instanceof HTMLTextAreaElement) tab.last = e.target.id.slice(6);
        }}
      >
        <header className="ph-strip">
          <div className="ph-tabs" aria-label="会话标签">
            {tabs.map((t, i) => {
              const title = pair(t)
                .map((id) => lookup(id).name)
                .join(' ＋ ');
              return (
                <div
                  className={at === i ? 'is-active' : ''}
                  key={t.left}
                  draggable
                  onDragStart={(e) => {
                    startDrag(e, t.right ? '' : t.left);
                    setDragTab(i);
                  }}
                  onDragEnd={endDrag}
                  onDragOver={(e) => {
                    if (dragTab !== undefined) {
                      e.preventDefault();
                      showDrop('tab-' + i);
                    }
                  }}
                  data-over={dragTab !== i && drop === 'tab-' + i}
                  onDrop={(e) => {
                    e.preventDefault();
                    reorder(i);
                    endDrag();
                  }}
                >
                  <button
                    title={title}
                    onClick={() => choose(i)}
                    aria-current={i === at ? 'page' : undefined}
                  >
                    <I n={t.right ? 'split' : 'chat'} s={15} />
                    <span>{title}</span>
                  </button>
                  <Tool icon="x" label={'关闭标签 · ' + title} click={() => closeTab(i)} />
                </div>
              );
            })}
            <Tool icon="plus" label="新对话" click={() => fresh()} />
          </div>
          {first && (
            <div className="ph-arrange">
              {beside ? (
                <>
                  <Tool icon="swap" label="互换左右" click={swap} />
                  <Tool icon="grid" label={four ? '收为两栏' : '四区并看'} click={arrange}>
                    <span>{four ? '收为两栏' : '四区并看'}</span>
                  </Tool>
                </>
              ) : (
                <Tool
                  icon="split"
                  label="在旁边打开"
                  click={() => chooser(first.id, (id) => open(id, true), '选择并排会话')}
                >
                  <span>并排</span>
                </Tool>
              )}
            </div>
          )}
        </header>
        <div
          className={'ph-desk ph-fields' + (beside && !focus ? ' duo' : '')}
          style={cells}
          onDragOver={(e) => {
            if (!drag || !first || drag === first.id || beside) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            showDrop(e.clientX - r.x < r.width / 2 ? 'left' : 'right');
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) showDrop('');
          }}
          onDrop={(e) => {
            if (!drag) return;
            e.preventDefault();
            combine(drag, drop === 'left');
            endDrag();
          }}
        >
          {!first ? (
            <div className="ph-closed">
              <Mark size={38} />
              <h2>会话和草稿都还在</h2>
              <button
                onClick={() => {
                  sidebar(true);
                  archives(false);
                }}
              >
                查看项目
              </button>
              <button onClick={() => fresh()}>新对话</button>
            </div>
          ) : (
            <>
              {(!focus || focus === first.id) && draw(first, beside)}
              {beside && !focus && (
                <Divider
                  label="调整两条会话的宽度"
                  value={tab!.ratio ?? 50}
                  resize={(n) => {
                    tab!.ratio = n;
                    refresh();
                  }}
                />
              )}
              {beside && (!focus || focus === beside) && draw(lookup(beside), first.id)}
            </>
          )}
          {(drop === 'left' || drop === 'right') && (
            <div className={'ph-drop ' + drop}>
              <I n="split" />在{drop === 'left' ? '左' : '右'}侧打开
            </div>
          )}
        </div>
      </div>
      {find && (
        <div className="ph-dim" onMouseDown={() => search(false)}>
          <div className="ph-find" onMouseDown={(e) => e.stopPropagation()}>
            <div>
              <I n="search" s={20} />
              <input
                autoFocus
                value={term}
                placeholder="搜索会话或原文"
                onChange={(e) => filter(e.target.value)}
              />
              <Tool icon="x" label="关闭搜索" click={() => search(false)} />
            </div>
            {data
              .filter(
                (c) =>
                  !c.archived &&
                  [c.project, c.name, ...c.history.flatMap((m) => [m.q, m.a])].join('').includes(term),
              )
              .map((c) => (
                <button key={c.id} onClick={() => open(c.id)}>
                  <I n="chat" />
                  {c.name}
                  <small>
                    {c.project}
                    {c.parent ? ' / ' + lookup(c.parent).name : ''}
                  </small>
                </button>
              ))}
          </div>
        </div>
      )}
      {menu && (
        <>
          <button className="ph-veil" aria-label="收起菜单" onClick={() => popup(undefined)} />
          <div className="ph-menu" style={{ left: menu.x, top: menu.y }}>
            {menu.title && <small>{menu.title}</small>}
            {menu.items.map(([s, fn, i], k) => (
              <button
                key={k}
                onClick={() => {
                  popup(undefined);
                  btn.current?.focus();
                  fn();
                }}
              >
                {i && <I n={i} />}
                <span>{s}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {selection && (
        <div
          className="ph-float"
          style={{ left: selection.x, top: selection.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button onClick={() => quote(selection, selection.id)}>
            <I n="quote" s={15} />
            引用
          </button>
          {selection.other && (
            <button onClick={() => quote(selection, selection.other!)}>
              <I n="arrow" s={15} />
              {lookup(selection.other).name}
            </button>
          )}
          <button onClick={() => chooser(selection.id, (id) => quote(selection, id), '引用到会话')}>
            其他会话
          </button>
        </div>
      )}
      {hint && (
        <div className="ph-toast" role="status">
          {hint}
        </div>
      )}
      {variant && <PrototypeSwitcher mode={mode} change={change} />}
    </div>
  );
}
type Props = {
  c: Chat;
  lookup: (id: string) => Chat;
  other?: string;
  refresh: () => void;
  send: (c: Chat) => void;
  pop: (items: Menu['items'], title?: string) => void;
  quote: (r: Ref, id: string) => void;
  select: (p?: Pop) => void;
  inspect: (r: Ref) => void;
  highlight?: Ref;
  notify: (s: string) => void;
  current: string[];
  options: (c: Chat) => void;
  map: ReactNode;
  fork: (m: Msg) => void;
  otherQuote: (r: Ref) => void;
  paired: boolean;
  detach: () => void;
  focused: boolean;
  focus: () => void;
};
function Pane({
  c,
  lookup,
  other,
  refresh,
  send,
  pop,
  quote,
  select,
  inspect,
  highlight,
  notify,
  current,
  options,
  map,
  fork,
  otherQuote,
  paired,
  detach,
  focused,
  focus,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const empty = !c.history.length;
  const article = c.view === 'preview' ? c.doc : undefined;
  const solo = c.view !== 'chat' && !c.together;
  const content = article ? <DocumentView {...{ c, refresh, article }} /> : c.view === 'graph' ? map : null;
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = c.scroll || 0;
    const pos = c.caret ?? c.draft.length;
    input.current?.setSelectionRange(pos, pos);
  }, [c, solo, !!content]);
  function showFile(name: string) {
    preview(c, name);
    refresh();
  }
  function view(v: Chat['view'], together = false) {
    c.view = v;
    c.together = together;
    if (v !== 'chat') c.lastExtra = v;
    refresh();
  }
  function toggleSplit() {
    const next = c.view === 'chat' ? c.lastExtra || 'graph' : c.view;
    view(next, !c.together);
  }
  function chosen(el: HTMLElement) {
    const s = getSelection();
    if (!s?.rangeCount || s.isCollapsed || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) return;
    const r = s.getRangeAt(0).getBoundingClientRect();
    select({
      id: c.id,
      text: s.toString(),
      other,
      x: Math.max(8, Math.min(r.left, innerWidth - 355)),
      y: Math.max(4, r.top - 49),
    });
  }
  const label = c.together ? (article ? '只看预览' : '只看图') : c.view === 'chat' ? '分栏' : '并看对话';
  const top = (
    <header className="ph-title">
      <div className="ph-crumb">
        <span>
          <I n="folder" s={16} />
          {c.project}
          <I n="right" s={13} />
        </span>
        <button onClick={() => options(c)}>
          <strong>{c.name}</strong>
          <I n="down" s={13} />
        </button>
        {paired && (
          <div className="ph-pairtools">
            {!focused && <Tool icon="detach" label="拆为独立标签" click={detach} />}
            <Tool
              icon={focused ? 'restore' : 'focus'}
              label={focused ? '退出聚焦' : '聚焦会话'}
              click={focus}
            />
          </div>
        )}
      </div>
      <div className="ph-actions">
        <Tool icon="chat" label="对话" active={c.view === 'chat'} click={() => view('chat')}>
          对话
        </Tool>
        <Tool icon="graph" label="工作图" active={c.view === 'graph'} click={() => view('graph', c.together)}>
          工作图
        </Tool>
        <Tool icon="split" label={label} active={c.together} click={toggleSplit}>
          <span>{label}</span>
        </Tool>
        {c.files.length > 0 && (
          <Tool
            icon="preview"
            label={'预览 · ' + c.files[0]}
            active={!!article}
            click={() =>
              pop(
                c.files.map((name) => [
                  name + (c.unread.includes(name) ? ' · 未读' : ''),
                  () => showFile(name),
                  'file',
                ]),
                '预览 · ' + c.files.length + ' 项',
              )
            }
          >
            <span>预览</span>
            {c.unread.length > 0 && <b>{c.unread.length}</b>}
            <I n="down" s={13} />
          </Tool>
        )}
      </div>
    </header>
  );
  const compose = (
    <div className="ph-inputwrap">
      <div className="ph-input">
        {c.refs.map((r, i) => (
          <div className="ph-token" key={i}>
            <button onClick={() => inspect(r)} title={r.text}>
              <I n="quote" s={15} />
              <b>{lookup(r.id).name}</b>
              <span>{r.text}</span>
            </button>
            <Tool
              icon="x"
              label="移除引用"
              click={() => {
                c.refs.splice(i, 1);
                refresh();
              }}
            />
          </div>
        ))}
        <textarea
          ref={input}
          id={'write-' + c.id}
          rows={2}
          aria-label={'输入到' + c.name}
          placeholder={empty ? '说说你想做什么…' : '继续聊，或输入 @ 引用会话…'}
          value={c.draft}
          onChange={(e) => {
            c.draft = e.currentTarget.value;
            c.caret = e.currentTarget.selectionStart;
            refresh();
          }}
          onBlur={(e) => {
            c.caret = e.currentTarget.selectionStart;
          }}
          onSelect={(e) => {
            c.caret = e.currentTarget.selectionStart;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(c);
            }
            if (e.key === '@' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              reference();
            }
          }}
        />
        <div className="ph-tools">
          <Tool
            icon="plus"
            label="添加内容"
            click={() =>
              pop([
                ['引用会话内容', reference, 'quote'],
                [
                  '插入示例文字',
                  () => {
                    c.draft += '请给我一条备选路线。';
                    refresh();
                    document.getElementById('write-' + c.id)?.focus();
                  },
                  'file',
                ],
              ])
            }
          />
          {empty && (
            <button
              onClick={() =>
                pop(
                  current.map((p) => [
                    p,
                    () => {
                      c.project = p;
                      c.parent = undefined;
                      refresh();
                    },
                    'folder',
                  ]),
                  '选择项目',
                )
              }
            >
              <I n="folder" s={15} />
              {c.project}
              <I n="down" s={12} />
            </button>
          )}
          <span className="ph-spacer" />
          <span title="仅保留在这个页面，不读取目录，不执行或发送">本地演示</span>
          <button
            className="ph-go"
            aria-label="在本页模拟发送"
            title="仅在原型内发送（Enter）"
            disabled={!c.draft.trim() && !c.refs.length}
            onClick={() => send(c)}
          >
            <I n="up" s={20} />
          </button>
        </div>
      </div>
    </div>
  );
  function reference() {
    pop(
      other
        ? [
            [
              lookup(other).name,
              () => {
                const v = lookup(other).history.at(-1);
                if (v) quote({ id: other, text: v.a }, c.id);
                else notify('该会话暂无回复');
              },
              'chat',
            ],
            ['选择其他会话', () => otherQuote({ id: '', text: '' }), 'search'],
          ]
        : [['选择会话', () => otherQuote({ id: '', text: '' }), 'search']],
      '引用最新回复',
    );
  }
  const dialog = (
    <div className={'ph-talk' + (empty ? ' ph-empty' : '')}>
      {empty ? (
        <div className="ph-ready">
          <Mark size={46} />
          <h1>想聊点什么？</h1>
        </div>
      ) : (
        <div
          className="ph-log"
          ref={box}
          id={'post-' + c.id}
          onScroll={(e) => {
            c.scroll = e.currentTarget.scrollTop;
          }}
        >
          <div className="ph-thread">
            {c.history.map((m, i) => {
              const r = {
                id: c.id,
                text:
                  m.a +
                  (c.id === 'trip' && i === 0
                    ? '\n正常开航，按原计划去直岛，傍晚坐船回高松。\n如果停航，改走栗林公园和北滨仓库，晚上仍住原酒店。'
                    : ''),
              };
              const hit = highlight?.id === c.id ? r.text.indexOf(highlight.text) : -1;
              return (
                <section className="ph-turn" key={i}>
                  {!!m.q && <div className="ph-question">{m.q}</div>}
                  <div className="ph-by">
                    <Mark size={23} />
                    <strong>AWOS</strong>
                    <time>{i === 0 ? '10:24' : '刚刚'}</time>
                  </div>
                  <div
                    className="ph-reply"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.shiftKey && e.key.startsWith('Arrow')) {
                        e.preventDefault();
                        const s = getSelection();
                        if (!s) return;
                        if (!s.rangeCount || !e.currentTarget.contains(s.anchorNode))
                          s.collapse(e.currentTarget, 0);
                        s.modify(
                          'extend',
                          e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? 'backward' : 'forward',
                          e.key === 'ArrowUp' || e.key === 'ArrowDown' ? 'line' : 'character',
                        );
                      }
                    }}
                    onMouseUp={(e) => chosen(e.currentTarget)}
                    onKeyUp={(e) => {
                      if (e.key.startsWith('Arrow')) chosen(e.currentTarget);
                    }}
                  >
                    {hit >= 0 && highlight ? (
                      <>
                        {r.text.slice(0, hit)}
                        <mark>{highlight.text}</mark>
                        {r.text.slice(hit + highlight.text.length)}
                      </>
                    ) : (
                      m.a
                        .split('\n')
                        .map((line, j) => (
                          <p key={j}>
                            {c.id === 'trip' && i === 0 && j === 0 ? <strong>{line}</strong> : line}
                          </p>
                        ))
                    )}
                    {hit < 0 && c.id === 'trip' && i === 0 && (
                      <ul>
                        <li>
                          <b>正常开航</b>，按原计划去直岛，傍晚坐船回高松。
                        </li>
                        <li>
                          <b>如果停航</b>，改走栗林公园和北滨仓库，晚上仍住原酒店。
                        </li>
                      </ul>
                    )}
                  </div>
                  {!!m.refs?.length && (
                    <div className="ph-cites">
                      {m.refs.map((v, j) => (
                        <button key={j} title={v.text} onClick={() => inspect(v)}>
                          <I n="link" s={13} />
                          {lookup(v.id)?.name || '材料'}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.file && (
                    <button className="ph-output" onClick={() => showFile(m.file!)}>
                      {c.id === 'trip' && article !== m.file && <Coast />}
                      <div>
                        <i>
                          <I n={c.id === 'trip' ? 'map' : 'file'} s={19} />
                        </i>
                        <b>{m.file}</b>
                        <small>{article === m.file ? '已打开' : c.id === 'trip' ? '行程单' : '文稿'}</small>
                        <I n="detach" s={16} />
                      </div>
                    </button>
                  )}
                  <div className="ph-under">
                    <Tool
                      icon="copy"
                      label="复制回复"
                      click={() =>
                        void navigator.clipboard.writeText(r.text).then(() => notify('已复制回复'))
                      }
                    />
                    <Tool
                      icon="quote"
                      label="引用回复"
                      click={() =>
                        pop(
                          [
                            ['引用到本会话', () => quote(r, c.id), 'quote'],
                            ...(other
                              ? [
                                  [
                                    '引用到' + lookup(other).name,
                                    () => quote(r, other),
                                    'arrow',
                                  ] as Menu['items'][number],
                                ]
                              : []),
                            ['其他会话…', () => otherQuote(r), 'search'],
                          ],
                          '整条回复',
                        )
                      }
                    />
                    <Tool
                      icon="branch"
                      label="从这里分支"
                      click={() =>
                        pop(
                          [['从第 ' + (i + 1) + ' 轮另开会话', () => fork(m), 'branch']],
                          '保留截至这轮的对话，不继承授权',
                        )
                      }
                    />
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}
      {compose}
      {empty && <small>仅在本页演示，不读取目录或调用助手</small>}
    </div>
  );
  return (
    <section id={'ph-' + c.id} className="ph-pane" aria-label={c.name}>
      {top}
      {content ? (
        <div
          className={'ph-fields' + (solo ? '' : ' duo')}
          style={{ '--ratio': c.balance + '%' } as CSSProperties}
        >
          {!solo && (
            <>
              {dialog}
              <Divider
                label={c.name + '内部分栏比例'}
                value={c.balance}
                resize={(n) => {
                  c.balance = n;
                  refresh();
                }}
              />
            </>
          )}
          {content}
        </div>
      ) : (
        dialog
      )}
    </section>
  );
}
function DocumentView({ c, article, refresh }: { c: Chat; article: string; refresh: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = body.current!;
    el.scrollTop = c.positions[article] ?? 0;
    el.querySelector('.ph-page-on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [article, c]);
  function shut(name: string) {
    c.pages = c.pages.filter((s) => s !== name);
    c.pins = c.pins.filter((s) => s !== name);
    if (c.doc === name) c.doc = c.pages.at(-1);
    if (!c.doc) {
      c.view = 'chat';
      c.lastExtra = undefined;
      c.together = false;
    }
    refresh();
  }
  const pinned = c.pins.includes(article);
  const days = article.includes('住宿')
    ? ['冈山站旁 · 1 晚', '高松站旁 · 2 晚', '尾道商店街 · 2 晚', '广岛市区 · 1 晚']
    : article.includes('备选')
      ? ['09:00 栗林公园', '12:00 赞岐乌冬', '14:00 北滨仓库', '17:00 高松港']
      : [
          '冈山 · 后乐园',
          '高松 · 老城散步',
          '直岛美术馆 / 停航改走高松',
          '仓敷 · 美观地区',
          '尾道 · 千光寺',
          '广岛 · 宫岛',
          '广岛 · 返程',
        ];
  return (
    <div
      className="ph-doc"
      ref={body}
      onScroll={(e) => {
        c.positions[article] = e.currentTarget.scrollTop;
      }}
    >
      <div>
        <section className="ph-pages">
          {[...c.pins, ...c.pages.filter((name) => !c.pins.includes(name))].map((name) => (
            <div key={name} className={name === article ? 'ph-page-on' : ''}>
              <button
                title={name}
                onClick={() => {
                  c.doc = name;
                  refresh();
                }}
              >
                <I n={c.pins.includes(name) ? 'pin' : 'file'} s={14} />
                <span>{name}</span>
              </button>
              <Tool icon="x" label={'关闭预览 · ' + name} click={() => shut(name)} />
            </div>
          ))}
        </section>
        <Tool
          icon="pin"
          active={pinned}
          label={pinned ? '取消固定' : '固定当前预览'}
          click={() => {
            c.pins = pinned ? c.pins.filter((s) => s !== article) : [...c.pins, article];
            refresh();
          }}
        />
      </div>
      <article>
        {c.id === 'trip' && <Coast />}
        <h2>{article}</h2>
        {c.id === 'trip' ? (
          days.map((d, i) => (
            <p key={i}>
              <small>0{i + 1}</small>
              {d}
            </p>
          ))
        ) : (
          <p>{c.history[0]?.a}</p>
        )}
      </article>
    </div>
  );
}
