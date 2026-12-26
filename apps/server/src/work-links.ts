import { createHash, randomUUID } from 'node:crypto';
import { ApiError } from './contracts.js';
import type { HandoffQuery, HandoffReply, HandoffSnapshot, WorkResult } from './work-contract.js';
import { queryHandoff } from './work-handoff.js';
import type { WorkService } from './work-service.js';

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
    if (include && (!('requestId' in body) || !('packageHash' in body))) throw invalid();
    const pack = await this.works.handoff(
      workId,
      runId,
      include && 'requestId' in body && 'packageHash' in body
        ? { runId, requestId: body.requestId, packageHash: body.packageHash }
        : undefined,
    );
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

  async query(runId: string, access: string, query: HandoffQuery): Promise<HandoffReply> {
    const grant = this.active(runId);
    if (!grant || access !== grant.access) return unavailable;
    if ('workId' in query && query.workId !== grant.workId) return unavailable;
    if (query.op === 'read' && (!grant.result || query.ref !== runId)) return unavailable;
    try {
      const pack = await this.works.handoff(grant.workId, runId);
      if (grant.result) {
        const detail = await this.works.detail(grant.workId, runId);
        if (
          !detail.actions.includes('download') ||
          !detail.result ||
          digest(detail.result) !== grant.result.digest
        )
          return unavailable;
        pack.snapshot.references = [grant.result.reference];
        pack.results[runId] = detail.result;
      }
      if (this.active(runId) !== grant) return unavailable;
      return queryHandoff(pack, query);
    } catch {
      return unavailable;
    }
  }
}
