import { createHash, randomUUID } from 'node:crypto';
import { ApiError } from './contracts.js';
import type { HandoffQuery, HandoffReply, HandoffSnapshot, WorkResult } from './work-contract.js';
import { resolveHandoff } from './work-handoff.js';
import type { WorkService } from './work-service.js';
import type { WorkOrganization } from './work-organization.js';

type Grant = {
  workId: string;
  runId: string;
  expiresAt: number;
  access: string;
  result?: { digest: string; reference: HandoffSnapshot['references'][number] };
};
const digest = (result: WorkResult) => createHash('sha256').update(JSON.stringify(result)).digest('hex');
const unavailable = { status: 'unavailable' } as const;
const invalid = () => new ApiError(400, 'INVALID_INPUT', '请核对交接版本和授权范围。');

export class WorkLinks {
  private readonly grants = new Map<string, Grant>();
  constructor(
    private readonly works: Pick<WorkService, 'handoff' | 'detail'>,
    private readonly organization: Pick<WorkOrganization, 'candidates' | 'references'>,
    private readonly now = Date.now,
  ) {}

  private active(runId: string) {
    const grant = this.grants.get(runId);
    if (!grant || grant.expiresAt > this.now()) return grant;
    this.grants.delete(runId);
    return undefined;
  }

  status(workId: string, runId: string) {
    const grant = this.active(runId);
    if (!grant || grant.workId !== workId) return { active: false };
    return { active: true, expiresAt: grant.expiresAt, includeResult: !!grant.result };
  }

  async update(port: number, workId: string, body: unknown) {
    if (
      !body ||
      typeof body !== 'object' ||
      !('runId' in body) ||
      typeof body.runId !== 'string' ||
      !('action' in body)
    )
      throw invalid();
    const { runId, action } = body;
    if (action === 'revoke') {
      if (this.active(runId)?.workId === workId) this.grants.delete(runId);
      return { active: false };
    }
    if (action !== 'issue' || !('includeResult' in body) || typeof body.includeResult !== 'boolean')
      throw invalid();
    const current = this.active(runId);
    const include = body.includeResult;
    let change;
    if (include) {
      if (!('requestId' in body) || !('packageHash' in body)) throw invalid();
      change = { runId, requestId: body.requestId, packageHash: body.packageHash };
    }
    const pack = await this.works.handoff(workId, runId, change);
    if (this.active(runId) !== current) throw new ApiError(409, 'LINK_CHANGED', '授权已更新，请重新确认。');
    const reference = pack.snapshot.references.find((r) => r.id === runId);
    const result = pack.results[runId];
    if (include && (!reference || !result)) throw invalid();
    const grant: Grant = { workId, runId, access: randomUUID(), expiresAt: this.now() + 30 * 60_000 };
    if (include && reference && result) grant.result = { reference, digest: digest(result) };
    for (const id of this.grants.keys()) this.active(id);
    this.grants.set(runId, grant);
    return { v: 1, port, runId, access: grant.access, expiresAt: grant.expiresAt };
  }

  async query(header: string, query: HandoffQuery, directory: string | null): Promise<HandoffReply> {
    let keys: unknown;
    try {
      keys = JSON.parse(header);
    } catch {
      return unavailable;
    }
    if (!Array.isArray(keys) || !keys.length) return unavailable;
    const grants = new Map<string, Grant>();
    for (const key of keys) {
      const value = this.active(key?.runId);
      if (!value || key.access !== value.access) return unavailable;
      grants.set(value.runId, value);
    }
    let scope = [...grants.values()];
    if (directory !== null) {
      if (query.op !== 'current' || !directory.trim()) return { status: 'invalid_query' };
      const matches = this.organization.candidates(directory, new Set(scope.map((entry) => entry.workId)));
      scope = scope.filter((entry) => matches.includes(entry.workId));
      if (!scope.length) return { status: 'unbound' };
    }
    try {
      const selected = [];
      for (const grant of scope) {
        if ('workId' in query && query.workId !== grant.workId) continue;
        if (query.op === 'trace' && query.attemptId && grant.runId !== query.attemptId) continue;
        if (query.op === 'read' && (!grant.result || grant.runId !== query.ref)) continue;
        const pack = await this.load(grant);
        if (!pack) return unavailable;
        selected.push(pack);
      }
      if (!selected.length) return unavailable;
      const reply = resolveHandoff(selected, query);
      if (reply.status === 'ok' && 'references' in reply && grants.size > 1) {
        for (const edge of await this.organization.references(reply.workId)) {
          const other = grants.get(edge.attemptId);
          if (!other?.result || other.workId !== edge.workId) continue;
          if (await this.load(other)) reply.references.push(other.result.reference);
        }
      }
      for (const grant of grants.values()) if (this.active(grant.runId) !== grant) return unavailable;
      return reply;
    } catch (error) {
      if (error instanceof ApiError) return unavailable;
      throw error;
    }
  }

  private async load(grant: Grant) {
    const { workId, runId } = grant;
    const pack = await this.works.handoff(workId, runId);
    if (grant.result) {
      const detail = await this.works.detail(grant.workId, runId);
      if (
        !detail.actions.includes('download') ||
        !detail.result ||
        digest(detail.result) !== grant.result.digest
      )
        return;
      pack.snapshot.references = [grant.result.reference];
      pack.results[runId] = detail.result;
    }
    return pack;
  }
}
