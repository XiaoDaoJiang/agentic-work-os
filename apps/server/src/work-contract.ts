export type WorkMode = 'demo' | 'codex';
export type WorkState =
  | 'running'
  | 'ready'
  | 'accepted'
  | 'rejected'
  | 'retained'
  | 'failed'
  | 'cancelled'
  | 'interrupted';
export type WorkAction =
  | 'cancel'
  | 'revise'
  | 'accept'
  | 'reject'
  | 'archive'
  | 'restore'
  | 'cleanup'
  | 'download';

export interface WorkExample {
  id: string;
  category: string;
  title: string;
  instruction: string;
}

export function exampleEdit(example: WorkExample, input: string) {
  if (!input.trim().startsWith(example.instruction)) return;
  const extra = input.trim().slice(example.instruction.length).trim();
  const command = extra
    .replace(/^请/, '')
    .replace(/[。！!]$/, '')
    .trim();
  if (['精简一点', '提炼要点', '改成表格'].includes(command)) return extra;
  if (example.id === 'poster' && ['改成暖色', '改成冷色'].includes(command)) return extra;
}

export interface WorkResult {
  summary: string;
  outputs: { name: string; mimeType: string; base64: string }[];
}

export interface TextSource {
  workId: string;
  attemptId: string;
  project: string;
  sha256: string;
  packageHash?: string;
}

export interface TextMaterial {
  source?: TextVersion;
  delivery: 'not_provided' | 'provided' | 'unknown';
}

export interface TextReceipt {
  id: string;
  kind: 'material.received';
  at: string | null;
}

export type TextVersion = TextSource & { version: number };

export type TextSubmission =
  | { status: 'absent' }
  | { status: 'pending'; source?: TextVersion }
  | { status: 'started'; workId: string; attemptId: string; source?: TextVersion };

export function isTextSource(value: unknown): value is TextSource {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { workId, attemptId, project, sha256, packageHash } = value as Record<string, unknown>;
  const id = /^[A-Za-z0-9_-]{8,100}$/;
  const hash = /^[a-f0-9]{64}$/;
  return (
    Object.keys(value).every((key) =>
      ['workId', 'attemptId', 'project', 'sha256', 'packageHash'].includes(key),
    ) &&
    typeof workId === 'string' &&
    id.test(workId) &&
    typeof attemptId === 'string' &&
    id.test(attemptId) &&
    typeof project === 'string' &&
    project === project.trim() &&
    !project.includes('\0') &&
    typeof sha256 === 'string' &&
    hash.test(sha256) &&
    (packageHash === undefined || (typeof packageHash === 'string' && hash.test(packageHash)))
  );
}

const graphemes = new Intl.Segmenter();
const numbers = /[+−-]?(?:\p{Sc} ?)?\p{Nd}+(?:[,.，．]\p{Nd}+)*(?: ?(?:[万亿]?元|[%％]))?/gu;

export function titleParts(text: string) {
  const segments = graphemes.segment(text);
  const amounts = Array.from(text.matchAll(numbers));
  return (index: number) => {
    const match = amounts.find((m) => m.index <= index && index < m.index + m[0].length);
    const first = segments.containing(match?.index ?? index);
    const last = match ? segments.containing(match.index + match[0].length - 1) : first;
    return { start: first.index, end: last.index + last.segment.length };
  };
}

export function summaryTitle(goal: string) {
  const title = goal.replace(/\s+/g, ' ');
  const limit = 80;
  if (title.length <= limit) return title;
  const part = titleParts(title);
  const gap = title.length - limit + 1;
  const suffix = title.length - 27;
  const sentence = title.lastIndexOf('。', suffix - 1) + 1;
  const tail = sentence >= title.length - limit / 2 ? sentence : suffix;
  let head = tail - gap;
  const left = part(head);
  const right = part(tail - 1);
  if (left.start < head && left.end < limit) head = left.end;
  else if (right.end > tail && right.start >= gap) head = right.start - gap;
  return title.slice(0, part(head).start) + '…' + title.slice(part(head + gap - 1).end);
}

export interface WorkSummary {
  id: string;
  driverName?: string | null;
  pendingRequests?: { questions: number; permissions: number };
  title: string;
  distinction?: string;
  mode: WorkMode;
  state: WorkState;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  latestRunId: string;
}

export interface WorkList {
  works: WorkSummary[];
  examples: WorkExample[];
  busy: boolean;
  activeWorkId: string | null;
}

export interface WorkSearchHits {
  goals: Record<string, string[]>;
  revisions: Record<string, { runId: string; version: number; words: string[] }[]>;
}

export interface WorkAttempt {
  id: string;
  driverName?: string | null;
  practice?: WorkPractice;
  rating?: PracticeRating;
  instruction: string;
  parentRunId?: string;
  requirements?: string;
  once?: true;
  state: WorkState;
  createdAt: string;
  finishedAt: string | null;
}

export interface NativeAssistant {
  id: string;
  parent: string | null;
  status: string;
  result?: string;
}

export interface WorkStep {
  assistants?: NativeAssistant[];
  label: string;
  status: 'active' | 'complete' | 'error';
}

export interface WorkOutput {
  result: WorkResult | null;
  progress: WorkStep[];
  pkg?: { id: string; sha256: string };
  check?: 'passed' | 'failed' | 'changed';
  cleaned?: boolean;
}

export type HandoffEvent =
  | { kind: 'attempt.started'; source: 'workbench'; ref: string }
  | { kind: 'result.sealed'; source: 'executor'; ref: string }
  | { kind: 'milestone'; source: 'agent' }
  | { kind: 'question.opened' | 'permission.opened'; source: 'adapter'; ref: string; blocking: boolean }
  | {
      kind: 'question.closed';
      source: 'adapter';
      ref: string;
      replyTo: string;
      outcome: 'answered' | 'expired' | 'withdrawn';
    }
  | {
      kind: 'permission.closed';
      source: 'adapter';
      ref: string;
      replyTo: string;
      outcome: 'allowed' | 'denied' | 'expired' | 'withdrawn';
    }
  | {
      kind: 'execution.ended';
      source: 'executor';
      outcome: 'success' | 'cancelled' | 'interrupted' | 'failed';
      resources: 'released' | 'held' | 'unknown';
    }
  | {
      kind: 'review.decided';
      source: 'workbench';
      ref: string;
      resultRef: string;
      outcome: 'accepted' | 'rejected' | 'retained';
    };

export type HandoffFact = HandoffEvent & {
  v: 1;
  id: string;
  workId: string;
  attemptId: string;
  seq: number;
  at: string;
  summary: string;
};

export interface HandoffSnapshot {
  v: 1;
  workId: string;
  attemptId: string;
  attemptNumber?: number;
  revision: number;
  mode: WorkMode;
  state: WorkState;
  goal: string;
  instruction: string;
  requirements?: string;
  nextRequirements?: string;
  once?: true;
  parentRunId?: string;
  parentVersion?: number;
  decisions: { attemptId: string; state: 'accepted' | 'rejected' | 'retained' }[];
  references: { id: string; workId: string; attemptId: string; title: string }[];
}

export interface Handoff {
  snapshot: HandoffSnapshot;
  trace: HandoffFact[];
  results: Record<string, WorkResult>;
}

export type WorkTraceLink =
  | { kind: 'requestedBy'; eventId: string; requestId: string }
  | { kind: 'replyTo'; eventId: string; targetEventId: string }
  | {
      kind: 'decisionOn' | 'revisedFrom' | 'selectedFrom';
      eventId: string;
      workId: string;
      attemptId: string;
    };

export interface WorkActivity {
  kind: 'demo' | 'execution' | 'review' | 'question' | 'permission';
  startEventId: string | null;
  endEventId: string | null;
  durationMs: number | null;
}

export interface WorkTrace {
  textMaterial?: TextMaterial;
  textReceipt?: TextReceipt;
  workId: string;
  attemptId: string;
  events: HandoffFact[];
  links: WorkTraceLink[];
  activities: WorkActivity[];
  unavailable: number;
}

export type HandoffQuery =
  | { op: 'current' }
  | { op: 'show'; workId: string }
  | { op: 'read'; ref: string }
  | { op: 'trace'; workId: string; attemptId?: string; after?: number };

export type HandoffReply =
  | ({ status: 'ok' } & HandoffSnapshot)
  | { status: 'ok'; result: WorkResult }
  | { status: 'ok'; workId: string; attemptId: string; events: HandoffFact[] }
  | { status: 'ambiguous'; choices: { workId: string; attemptId: string; title: string }[] }
  | { status: 'invalid_query' | 'invalid_pack' | 'unbound' | 'unavailable' };

export interface WorkDetail {
  textMaterial?: TextMaterial;
  interactions?: WorkInteractionsView;
  work: WorkSummary;
  nextRequirements?: string;
  history: WorkAttempt[];
  current: WorkAttempt;
  progress: WorkStep[];
  result: WorkResult | null;
  actions: WorkAction[];
  notice: string | null;
  packageHash: string | null;
}

export type WorkPrompt =
  | { kind: 'question'; questions: { text: string; options: string[]; allowText: boolean }[] }
  | { kind: 'permission'; operation: 'file' | 'command' };

export type WorkInteraction = WorkPrompt & {
  id: string;
  blocking: boolean;
  state: 'pending' | 'submitted' | 'confirmed' | 'expired';
};

export type WorkReply = { runId: string; id: string } & ({ answers: string[] } | { decision: 'decline' });

export interface WorkInteractionsView {
  capabilities: {
    access: 'workspace-write';
    network: false;
    approval: 'never';
    reviewer: 'none';
    ask: boolean;
    steer: false;
  };
  requests: WorkInteraction[];
}

export interface WorkInput {
  textSource?: TextSource;
  directories?: string[];
  practiceId?: string;
  mode: WorkMode;
  instruction: string;
  materials?: WorkResult['outputs'];
  requestId: string;
  exampleId?: string;
}

export interface WorkChange {
  practiceId?: string;
  runId: string;
  sourceRunId?: string;
  requirements?: string;
  once?: true;
  requestId: string;
  packageHash: string | null;
  instruction?: string;
  materials?: WorkResult['outputs'];
}

export interface WorkContext {
  practice?: WorkPractice;
  mode: WorkMode;
  requirements?: string;
  once?: true;
  instruction: string;
  exampleId?: string;
  parentRunId?: string;
}

export type PracticeRating = 'helpful' | 'neutral' | 'harmful';
export interface WorkPractice {
  id: string;
  sourceWorkId: string;
  sourceRunId: string;
  version: number;
  title: string;
  project: string;
  mode: WorkMode;
  text: string;
}
export interface PracticeList {
  project: string;
  choices: WorkPractice[];
}
export const practiceLimit = 500;

export const maxMaterialCount = 8;
export const maxMaterialBytes = 8 * 1024 * 1024;
export const materialExtensions: readonly string[] = [
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'pdf',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'xls',
  'xlsx',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
];

export function validMaterialName(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return (
    dot > 0 &&
    name.length <= 160 &&
    materialExtensions.includes(name.slice(dot + 1).toLowerCase()) &&
    !/[<>:"/\\|?*]/.test(name) &&
    !Array.from(name).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
    !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *\./i.test(name)
  );
}

export interface WorkOrganizationData {
  workId: string;
  parentId: string | null;
  project: string;
  tags: string[];
  directories: string[];
  revision: number;
}

export interface WorkReference {
  workId: string;
  attemptId: string;
  version: number;
}
export type WorkOrganizationDetail = WorkOrganizationData & {
  references: WorkReference[];
  backlinks: WorkReference[];
  unavailable: number;
};

export type Preview = { id: string; page?: string } & WorkResult['outputs'][number];
export type Turn = {
  people?: number;
  baseId?: string;
  baseQuoteId?: string;
  updateDefault?: boolean;
  interrupted?: boolean;
  id: string;
  text: string;
  reply: string;
  replyIds?: string[];
  additionalReplies?: string[];
  submissionId?: string;
  submittedRevision?: number;
  previews?: Preview[];
  quotes?: (SubmittedQuote | ErasedQuote)[];
};
export type ErasedQuote = { id: string; targetId: string; targetTurnId: string; sourceStatus: 'erased' };
export type SubmittedQuote = DraftQuote & { targetId: string; targetTurnId: string };
export type DraftQuote = {
  replyId?: string;
  sourceId?: string;
  version?: string;
  selectedBy?: 'user';
  sourceStatus?: 'current' | 'updated' | 'legacy' | 'unavailable' | 'deleted';
  id: string;
  turnId: string;
  start: number;
  end: number;
  scope: 'selection' | 'reply' | 'round' | 'conversation';
  entryId?: string;
  revoked?: boolean;
  excerpt: string;
};

export type QueuedMessage = Omit<Turn, 'reply' | 'previews'> & {
  state: 'pending' | 'withdrawn' | 'submitted' | 'steered';
  receipt?: { turnId: string; requestId: string; status: 'received' };
  edits: string[];
};

export type Conversation = {
  directory?: string;
  archived?: boolean;
  defaultPeople?: number;
  branchFrom?: { id: string; turnId: string; round: number };
  queue?: QueuedMessage[];
  runState?: 'busy' | 'failed' | 'stopped' | 'approval' | 'blocked';
  parentId?: string;
  draftQuotes?: DraftQuote[];
  id: string;
  project: string;
  title: string;
  revision: number;
  draft: string;
  turns: Turn[];
};

function peopleIn(text: string) {
  return [...new Set(Array.from(text.matchAll(/(\d+)\s*人/g), (m) => Number(m[1])))];
}

export function canStart(chat: Conversation, quote: DraftQuote) {
  return (
    quote.sourceId === chat.id &&
    quote.sourceStatus === 'current' &&
    (quote.scope === 'round' || quote.scope === 'reply') &&
    chat.turns.some((t) => t.id === quote.turnId && t.reply && !t.interrupted)
  );
}

export function revisionTerms(chat: Conversation, text: string, request: unknown) {
  const counts = peopleIn(text);
  if (request === undefined) {
    const people =
      counts.length === 1 && counts[0] && Number.isSafeInteger(counts[0]) ? counts[0] : chat.defaultPeople;
    return { people };
  }
  if (!request || typeof request !== 'object' || chat.runState) return;
  const { quoteId, people, scope } = request as Record<string, unknown>;
  const quote = chat.draftQuotes?.find((q) => q.id === quoteId);
  if (!quote || !canStart(chat, quote) || (scope !== 'once' && scope !== 'default')) return;
  if (people !== undefined && (typeof people !== 'number' || !Number.isSafeInteger(people) || people <= 0))
    return;
  if (counts.some((n) => n !== people) || (chat.defaultPeople && !people)) return;
  return { people, baseId: quote.turnId, baseQuoteId: quote.id, updateDefault: scope === 'default' };
}

export function roundText(turn: Turn) {
  return [
    '提问：' + turn.text,
    ...[turn.reply, ...(turn.additionalReplies ?? [])].map((reply, i) => '回复 ' + (i + 1) + '：' + reply),
  ].join('\n');
}

export function forgetSource(chat: Conversation, id: string) {
  let changed = false;
  if (chat.parentId === id) {
    delete chat.parentId;
    changed = true;
  }
  for (const quote of chat.draftQuotes ?? []) {
    if (quote.sourceId !== id) continue;
    quote.excerpt = '';
    quote.sourceStatus = 'deleted';
    changed = true;
  }
  for (const record of [...chat.turns, ...(chat.queue ?? [])]) {
    for (const quote of record.quotes ?? []) {
      if (quote.sourceStatus === 'erased' || quote.sourceId !== id) continue;
      quote.sourceStatus = 'deleted';
      changed = true;
    }
  }
  return changed;
}

export function selectedReply(turn: Turn, replyId?: string) {
  if (replyId === undefined) return turn.reply;
  const index = turn.replyIds?.indexOf(replyId) ?? -1;
  return index === 0 ? turn.reply : turn.additionalReplies?.[index - 1];
}

export function matchesQuote(turn: Turn | undefined, q: DraftQuote) {
  if (!turn || turn.interrupted || q.revoked) return false;
  if (q.scope === 'round') return roundText(turn) === q.excerpt;
  if (q.scope === 'conversation') return !q.excerpt;
  return selectedReply(turn, q.replyId)?.slice(q.start, q.end) === q.excerpt;
}

export function visibleEdges(chats: Conversation[]) {
  const byId = new Map(chats.map((chat) => [chat.id, chat]));
  return chats.flatMap((target) =>
    [...target.turns, ...(target.queue ?? []).filter((item) => item.state !== 'submitted')].flatMap(
      (turn, index) =>
        (turn.quotes ?? []).flatMap((quote) => {
          if (quote.sourceStatus === 'erased') return [];
          const source = quote.sourceId && byId.get(quote.sourceId);
          if (
            !source ||
            quote.targetId !== target.id ||
            quote.targetTurnId !== turn.id ||
            !['current', 'updated'].includes(quote.sourceStatus ?? '')
          )
            return [];
          const i = source.turns.findIndex((item) => item.id === quote.turnId);
          if (i < 0 || !matchesQuote(source.turns[i], quote)) return [];
          const item = 'state' in turn ? turn : undefined;
          const receipt = item?.receipt;
          const to = item
            ? receipt?.status === 'received' && receipt.requestId === item.id
              ? target.turns.findIndex((t) => t.id === receipt.turnId) + 1
              : 0
            : index + 1;
          const state = item?.state ?? 'submitted';
          const destination =
            state === 'pending'
              ? '待发'
              : state === 'withdrawn'
                ? '已撤回 · 未提供'
                : state === 'steered'
                  ? to
                    ? '第 ' + to + ' 轮已收到引导'
                    : '引导回执缺失'
                  : '第 ' + to + ' 轮' + (turn.interrupted ? ' · 已中断' : '');
          return [{ quote, source, target, from: i + 1, to, state, destination }];
        }),
    ),
  );
}

export type Edge = ReturnType<typeof visibleEdges>[number];

export function exchanges(edges: Edge[], chatId: string) {
  const groups = new Map<string, Edge[]>();
  for (const edge of edges) {
    const { source, target } = edge;
    if (source.id === target.id || (source.id !== chatId && target.id !== chatId)) continue;
    const key = JSON.stringify([source.id, target.id]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(edge);
  }
  return [...groups.values()];
}

export function trace(edges: Edge[], turnId: string, direction: 'up' | 'down') {
  const paths = new Map<string, Edge[]>();
  for (const edge of edges) {
    const id = direction === 'up' ? edge.quote.targetTurnId : edge.quote.turnId;
    if (!paths.has(id)) paths.set(id, []);
    paths.get(id)!.push(edge);
  }
  const result: Edge[] = [];
  const pending = new Set([turnId]);
  for (const id of pending) {
    for (const edge of paths.get(id) ?? []) {
      result.push(edge);
      pending.add(direction === 'up' ? edge.quote.turnId : edge.quote.targetTurnId);
    }
  }
  return result;
}
