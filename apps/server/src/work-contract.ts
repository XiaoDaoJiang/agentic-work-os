export type WorkMode = 'demo' | 'codex';
export type WorkState =
  | 'running'
  | 'ready'
  | 'accepted'
  | 'rejected'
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
  requestId: string;
  packageHash: string | null;
  instruction?: string;
  materials?: WorkResult['outputs'];
}

export interface WorkContext {
  mode: WorkMode;
  instruction: string;
  exampleId?: string;
  parentRunId?: string;
}
