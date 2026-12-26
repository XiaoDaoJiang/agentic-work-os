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

export interface WorkSummary {
  id: string;
  title: string;
  distinction?: string;
  mode: WorkMode;
  state: WorkState;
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

export interface WorkAttempt {
  id: string;
  instruction: string;
  parentRunId?: string;
  requirements?: string;
  once?: true;
  state: WorkState;
  createdAt: string;
  finishedAt: string | null;
}

export interface WorkStep {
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

export interface WorkDetail {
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

export interface WorkInput {
  mode: WorkMode;
  instruction: string;
  materials?: WorkResult['outputs'];
  requestId: string;
  exampleId?: string;
}

export interface WorkChange {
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
  mode: WorkMode;
  requirements?: string;
  once?: true;
  instruction: string;
  exampleId?: string;
  parentRunId?: string;
}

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
