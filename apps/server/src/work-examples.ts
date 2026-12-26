import type { WorkExample, WorkResult } from './work-contract.js';
import { exampleEdit } from './work-contract.js';

type Format = 'full' | 'short' | 'points' | 'lead' | 'table';
type Palette = 'cool' | 'warm';
type Output = WorkResult['outputs'][number];
type Section = { label: string; point: string; detail: string };
type Draft = { intro: string; sections: Section[]; filename?: string };
type Scenario = Draft & {
  example: WorkExample;
  steps: [string, string, string];
  code?: string;
  poster?: true;
};

const scenarios: Scenario[] = [
  {
    example: {
      id: 'writing',
      category: '写作',
      title: '写一封傍晚换书会邀请',
      instruction: '写一封给邻居的傍晚换书会邀请。希望语气亲切，把带几本书、几点集合和遇雨怎么办说清楚。',
    },
    steps: ['读取换书会的演示设定', '写出邀请正文和到场提示', '准备可复制、可下载的邀请稿'],
    intro: '演示 · 傍晚换书会邀请稿',
    filename: 'book-swap-invitation.md',
    sections: [
      {
        label: '邀请',
        point: '周六 17:30，带一本书到院子里的长桌。',
        detail:
          '邻居们，周六傍晚我们在院子里摆一张长桌。17:30 开始。如果书架上有本你舍不得扔、又很想让别人读到的书，就带它来坐坐吧。',
      },
      {
        label: '怎么参加',
        point: '用纸条留一句推荐语，也可以空手来翻书。',
        detail:
          '给书夹一张纸条，写下你喜欢它的一个理由。到场后把书放在桌上，选一本想读的带回家。没找到合适的书也可以空手来，我们留两把椅子给想聊一会儿的人。',
      },
      {
        label: '遇雨',
        point: '下雨就移到一楼活动室，时间照旧。',
        detail: '下雨的话，我们就把桌子搬到一楼活动室，仍然是 17:30 见。',
      },
    ],
  },
  {
    example: {
      id: 'travel',
      category: '旅行',
      title: '安排一个不赶路的江边周末',
      instruction: '给两个人排一个不赶路的江边周末。每天安排一件主要的事，留出午休，还要有雨天备选。',
    },
    steps: ['载入虚构江城的演示场景', '按半天排步行、休息和雨天备选', '整理成可下载的两日行程'],
    intro: '演示 · 两人江边周末。地点为虚构设定，时间用于示范行程节奏。',
    filename: 'riverside-weekend.md',
    sections: [
      {
        label: '周六',
        point: '下午沿江散步，傍晚到桥边折返。',
        detail:
          '周六｜午餐后先休息一小时。15:30 左右从河堤入口出发，走到第一座桥就掉头；遇见喜欢的河段就坐一会儿。晚饭在住处附近解决。',
      },
      {
        label: '周日',
        point: '上午逛街巷，中午留出收拾、返程时间。',
        detail:
          '周日｜早饭后选两条相邻的小巷慢慢走，一人挑一家想进去的店。中午回住处附近吃饭，中间整段留给收拾和返程。',
      },
      {
        label: '下雨',
        point: '保留休息时段，把散步换成室内活动。',
        detail:
          '雨天｜周六改为找一间离住处近的书店或茶馆。周日只安排一处室内展览。确认营业时间和交通后再把真实地名填进行程。',
      },
    ],
  },
  {
    example: {
      id: 'poster',
      category: '艺术',
      title: '做一张海边换书会海报',
      instruction: '做一张海边小型换书会的竖版海报。想看蓝色海水、落日和一本摊开的书，给我可保存的 SVG。',
    },
    steps: ['载入海边换书会的演示设定', '排好落日、海浪、书页和活动信息', '准备独立的 SVG 海报'],
    intro: '演示 · 海边换书会海报',
    poster: true,
    sections: [
      {
        label: '画面',
        point: '落日下的两张书页像两张帆。',
        detail: '一轮平涂落日放在海面上方。摊开的书由两块浅色纸面组成，书脊正对海面的光路。',
      },
      {
        label: '版式',
        point: '竖幅上标明活动和集合时间，窄屏也能看清。',
        detail: '标题放在插画上方，把集合信息压到海边蓝色的页脚。下载的 SVG 可在浏览器打开，也可以继续编辑。',
      },
    ],
  },
  {
    example: {
      id: 'coding',
      category: '编程',
      title: '写个小脚本汇总水果数量',
      instruction: '写一个不用装依赖的 Node.js 小脚本，把演示订单里重复的水果合并计数，再打印总数。',
    },
    steps: ['载入虚构水果订单和演示目标', '准备计数逻辑和可核对的预期结果', '打包可下载的 Node.js 脚本'],
    intro: '演示 · 水果订单汇总',
    code: `const orders = [
  { fruit: '苹果', quantity: 2 },
  { fruit: '梨', quantity: 2 },
  { fruit: '苹果', quantity: 1 },
];

const totals = new Map();
for (const { fruit, quantity } of orders) {
  totals.set(fruit, (totals.get(fruit) ?? 0) + quantity);
}

let total = 0;
for (const [fruit, quantity] of totals) {
  console.log(fruit + '：' + quantity);
  total += quantity;
}
console.log('总计：' + total);
`,
    sections: [
      {
        label: '运行',
        point: '下载文件，在终端运行 node fruit-totals.mjs。',
        detail:
          '下载 fruit-totals.mjs 后，在该文件所在目录执行 node fruit-totals.mjs。脚本使用内置示例订单，无需安装依赖。',
      },
      {
        label: '核对',
        point: '苹果 3 个，梨 2 个，总计 5 个。',
        detail:
          '第一行和第三行订单各有 2 个、1 个苹果，合计 3 个。第二行有 2 个梨。终端依次显示苹果 3，梨 2，总计 5。',
      },
    ],
  },
  {
    example: {
      id: 'research',
      category: '研究',
      title: '比较两种社区活动报名办法',
      instruction: '帮我比较纸质报名和线上报名。用模拟观察说明各自的优劣，再列出正式试行时要收集的证据。',
    },
    steps: ['载入报名流程的演示观察', '对照报名完成率和志愿者交接成本', '列出试行待验证的假设'],
    intro: '演示 · 社区活动报名比较。下面是模拟观察。',
    filename: 'signup-pilot.md',
    sections: [
      {
        label: '纸质报名',
        point: '适合现场协助，交接时需要重新录入。',
        detail:
          '在模拟纸质报名中，志愿者能当场帮填；当天收摊后，另一个人要把手写名单录进表格，可能漏掉后补的一行。',
      },
      {
        label: '线上报名',
        point: '远处也能报名，扫码失败的人需要后备通道。',
        detail:
          '在模拟线上报名中，提交后直接进入名单，能看到名额余量。模拟遇到的两个障碍是打不开扫码页面，以及同一个人多次提交。',
      },
      {
        label: '试行办法',
        point: '同场保留两种入口，记录完成率、耗时和重复名额。',
        detail:
          '把同一场活动的名额平分给两个入口。分别记录尝试和完成的人数、志愿者处理分钟数、重复记录数。结束后比较完成率和处理成本，现场询问未完成者卡在何处。',
      },
    ],
  },
  {
    example: {
      id: 'daily',
      category: '日常',
      title: '定一套工作日回家的轻量流程',
      instruction: '给我一套工作日回家后 20 分钟的整理流程。别安排大扫除，累的时候能轻松减到 5 分钟。',
    },
    steps: ['读取 20 分钟整理的演示设定', '拆成进门、台面和明早准备', '写出疲惫时可用的 5 分钟版本'],
    intro: '演示 · 回家后的 20 分钟',
    sections: [
      {
        label: '进门',
        point: '前 5 分钟：钥匙归位，外衣挂起。',
        detail: '进门 5 分钟｜把钥匙和包都放到固定位置，外衣挂起。需要处理的单据先集中进同一个小盒子。',
      },
      {
        label: '厨房',
        point: '接着 10 分钟：只清出一块能用的台面。',
        detail: '接着 10 分钟｜把杯碟收进水槽，擦出明早能放早餐的一小块台面。杂物装进篮子，到周末再分。',
      },
      {
        label: '明早',
        point: '最后 5 分钟：将明天要带的东西放在门边。',
        detail:
          '最后 5 分钟｜看一下明早第一件事，把必须带走的东西放在门边。今天如果太累，只做「钥匙归位、清出一块台面、包放门边」，五分钟到就停。',
      },
    ],
  },
  {
    example: {
      id: 'creative',
      category: '创意',
      title: '设计一场下班路上的声音寻宝',
      instruction:
        '为社区做一张声音寻宝卡。每个人在 15 分钟内能玩完，不需要录音，最后留下一个有意思的小作品。',
    },
    steps: ['读取声音寻宝的演示玩法', '拟定三个可以徒步完成的观察题', '整理玩法和交回的小作品'],
    intro: '演示 · 15 分钟声音寻宝卡',
    filename: 'sound-hunt.md',
    sections: [
      {
        label: '出发',
        point: '沿常走的路选三个停留点，每处听 30 秒。',
        detail:
          '给自己十五分钟，沿平常的回家路线走。在三个有地方停脚的点各听半分钟，试着听清脚步声之外的一个声音。',
      },
      {
        label: '三个问题',
        point: '找一声有节拍的、一声很远的、一声分不清来源的。',
        detail:
          '第一格：哪种声音在打拍子？第二格：哪种声音从远处传来？第三格：哪种声音你叫不出名字？每格用一行字，连上你听见它的地点。',
      },
      {
        label: '作品',
        point: '选三行装成一张手写「声音明信片」。',
        detail:
          '把三行按听见的先后排好，中间用一道空白当停顿。给这个地方取个只有你听得懂的名字，署在右下角。',
      },
    ],
  },
  {
    example: {
      id: 'complex',
      category: '综合',
      title: '为缩编的社区活动重排方案',
      instruction:
        '社区活动临时只有两个志愿者，场地也变小了。用虚构数据做份当天能用的取舍清单，保留最重要的体验。',
    },
    steps: ['载入人手与场地的演示约束', '按参与者体验和现场容量做取舍', '写出当天执行表和改方案的触发点'],
    intro: '演示 · 缩编活动执行单。人员与容量均为虚构设定。',
    filename: 'small-event-runbook.md',
    sections: [
      {
        label: '保留',
        point: '保留换书。每轮最多 12 人，桌边操作 15 分钟。',
        detail:
          '房间按示例设定最多容纳 12 位参与者。每轮保留选书和留言，暂停手工区与上台介绍。两轮之间留 5 分钟清桌和清点。',
      },
      {
        label: '分工',
        point: '一人管入口和轮候号，一人照看桌面和进度。',
        detail:
          '入口发本轮号和下一轮号，告诉等待的人开场时间。桌边志愿者提前 3 分钟提示收尾，下一轮只在清点后放人。',
      },
      {
        label: '改方案',
        point: '只剩一位志愿者时，改成按时段自取。',
        detail:
          '开始前半小时核对人数和场地。若只剩一位志愿者，暂停集中换书，改为志愿者可视范围内的自取桌，预约分时段进场。',
      },
    ],
  },
];

export const examples = scenarios.map(({ example }) => example);

const feedback: [RegExp, Format][] = [
  [/^(?:精简|缩短|简短|写短|简化)(?:一下|一点|一些|点|版)?$/, 'short'],
  [/^(?:提炼|列出|只留|保留|给我|输出)?(?:重点|要点|清单)(?:版)?$/, 'points'],
  [/^(?:把)?(?:重点|要点)(?:放|放在|移到|提前到|提到)?(?:最)?(?:前面|开头|前|置顶)$/, 'lead'],
  [/^(?:改成|整理成|换成|输出|用|做成)?(?:一个)?表格(?:版)?$/, 'table'],
];

const customSteps = ['读取自定义要求', '摘录目标片段并准备一张演示行动卡', '整理可填写、可下载的文本'];

export function demoSteps(exampleId?: string): string[] {
  return (scenarios.find(({ example }) => example.id === exampleId)?.steps ?? customSteps).slice();
}

function customDraft(original: string): Draft {
  const fragments = original
    .split(/[\n。！？；!?;]+/)
    .map((fragment) => fragment.trim())
    .filter(Boolean)
    .slice(0, 3);
  const excerpts = fragments.map((fragment) => {
    const characters = Array.from(fragment);
    return characters.length > 80 ? characters.slice(0, 80).join('') + '…' : fragment;
  });
  const quoted = excerpts.map((excerpt) => '「' + excerpt + '」').join('、');
  return {
    intro: '演示 · 自定义行动卡。未调用模型。卡片从你的输入摘录目标，供你填写下一步。',
    filename: 'work-card.md',
    sections: [
      { label: '目标片段', point: quoted || '待填写', detail: '从你的输入摘录\n' + (quoted || '待填写') },
      {
        label: '第一步',
        point: '待填写。先列出已有材料，挑出第一件能动手的事。',
        detail: '第一步 · 待填写\n先列出已有材料，挑出第一件能动手的事。',
      },
      {
        label: '验收标准',
        point: '待填写。写下期望拿到的文件或答案。',
        detail: '验收标准 · 待填写\n写下你期望拿到的文件或答案，以及用什么标准判断它可用。',
      },
    ],
  };
}

function renderDraft(draft: Draft, format: Format): string {
  const { sections } = draft;
  const details = sections.map(({ detail }) => detail).join('\n\n');
  if (format === 'full') return details;
  if (format === 'short') return sections.map(({ point }) => point).join('\n');
  if (format === 'table') {
    const cell = (text: string) => text.replace(/\|/g, '\\|');
    const rows = sections.map(({ label, point }) => '| ' + cell(label) + ' | ' + cell(point) + ' |');
    return ['| 要点 | 内容 |', '| --- | --- |', ...rows].join('\n');
  }
  const points = sections.map(({ label, point }) => '- ' + label + ' · ' + point).join('\n');
  return format === 'lead' ? points + '\n\n' + details : points;
}

function output(name: string, text: string, mimeType = 'text/plain'): Output {
  return { name, mimeType, base64: Buffer.from(text, 'utf8').toString('base64') };
}

export function demoResult(original: string, revisions: string[], exampleId?: string): WorkResult {
  const selected = scenarios.find(({ example }) => example.id === exampleId);
  const edit = selected && exampleEdit(selected.example, original);
  const scenario = edit || selected?.example.instruction === original.trim() ? selected : undefined;
  const draft = scenario ?? customDraft(original);
  let format: Format = 'full';
  let palette: Palette = 'cool';
  let unsupported = false;
  for (const revision of edit ? [edit, ...revisions] : revisions) {
    const request = revision.replace(/[\s。！？!?，,]+/g, '').replace(/^(?:请帮我|请|帮我)/, '');
    const choice = feedback.find(([pattern]) => pattern.test(request));
    unsupported = false;
    if (choice) {
      format = choice[1];
    } else if (scenario?.poster && /^(?:改成|换成)?[冷暖]色(?:调)?$/.test(request)) {
      palette = request.includes('暖') ? 'warm' : 'cool';
    } else {
      unsupported = true;
    }
  }

  const text = draft.intro + '\n\n' + renderDraft(draft, format);
  const outputs = draft.filename ? [output(draft.filename, text + '\n')] : [];
  if (scenario?.poster) outputs.push(output('seaside-book-swap.svg', poster(palette), 'image/svg+xml'));
  if (scenario?.code) outputs.push(output('fruit-totals.mjs', scenario.code));

  const suggestions = scenario?.poster
    ? '「精简一点」「提炼要点」「改成表格」或「改成暖色」'
    : '「精简一点」「提炼要点」或「改成表格」';
  const notice = '演示暂不支持这条修改，以下保留原有成果。可以试试' + suggestions + '。\n\n';
  return { summary: unsupported ? notice + text : text, outputs };
}

function poster(palette: Palette): string {
  const [paper, ink, sky, sun, sea, foam, page] =
    palette === 'warm'
      ? ['#fff2dc', '#4a231c', '#d98478', '#f9bd63', '#8e483b', '#ffc1a3', '#f6d1a2']
      : ['#f5efd9', '#122f37', '#81afb2', '#f7b160', '#246269', '#a8d5cc', '#dce3c8'];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="760" viewBox="0 0 600 760" role="img" aria-labelledby="poster-title">
  <title id="poster-title">海边换书会</title>
  <rect width="600" height="760" fill="${paper}"/>
  <path d="M38 44H563" stroke="${ink}" stroke-width="2"/>
  <g fill="${ink}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif">
    <text x="39" y="79" font-size="23" font-weight="700" letter-spacing="3">SEASIDE BOOK SWAP</text>
    <text x="36" y="170" font-size="83" font-weight="800" letter-spacing="4">海边换书会</text>
  </g>
  <svg x="38" y="207" width="524" height="395" viewBox="0 0 524 395">
    <rect width="524" height="395" fill="${sky}"/>
    <circle cx="262" cy="147" r="96" fill="${sun}"/>
    <path d="M0 218Q67 208 128 215T262 215T393 212T524 213V395H0Z" fill="${sea}"/>
    <path d="M0 257Q61 245 124 255T254 257T404 250T524 252M0 304Q75 287 149 306T321 301T524 298M0 363Q64 346 151 361T321 355T524 354" fill="none" stroke="${foam}" stroke-width="2" opacity=".65"/>
    <path d="M191 229Q255 225 334 229M209 241Q258 237 311 242M223 252Q259 250 294 253" fill="none" stroke="${sun}" stroke-width="3" stroke-linecap="round"/>
    <path d="M109 271Q187 234 262 284Q335 234 414 271L445 325Q340 313 262 366Q184 313 79 325Z" fill="${ink}" stroke="${ink}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M111 259Q188 225 262 279V349Q181 303 82 313Z" fill="${paper}"/>
    <path d="M413 259Q336 225 262 279V349Q343 303 442 313Z" fill="${page}"/>
    <path d="M127 268Q188 247 239 279M118 282Q185 262 239 295M109 297Q180 278 239 312M399 269Q340 247 286 279M407 282Q341 263 286 295M414 297Q347 278 286 311" fill="none" stroke="${sea}" stroke-width="2" stroke-linecap="round"/>
    <path d="M365 112Q377 103 386 113Q395 101 408 108M398 84Q407 77 414 85Q421 76 430 81" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round"/>
    <path d="M76 111h31m-16-15v30M132 144h18m-9-9v18" stroke="${paper}" stroke-width="2" stroke-linecap="round"/>
  </svg>
  <path d="M38 638H563" stroke="${ink}" stroke-width="2"/>
  <g fill="${ink}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif">
    <text x="39" y="687" font-size="34" font-weight="700">周六 17:30</text>
    <text x="560" y="687" text-anchor="end" font-size="34" font-weight="700">灯塔旁长桌</text>
    <text x="39" y="725" font-size="23">带一本愿意送给下一位读者的书。</text>
    <text x="560" y="725" text-anchor="end" font-size="20">演示活动</text>
  </g>
</svg>`;
}
