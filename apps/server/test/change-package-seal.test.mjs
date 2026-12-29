import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { openArtifactTestDb } from './fixtures/artifact-db.mjs';
import { createArtifactStore } from '../runtime/artifact-store.mjs';
import { buildChangePackage } from '../runtime/change-package.mjs';
import { sealUniqueChangePackage } from '../runtime/change-package-seal.mjs';
const verificationInvocation = {
  verification_invocation_v0: {
    execution: { mode: 'argv', program: 'node', argv: ['--version'] },
    cwd_binding: 'assigned_workspace',
    env: { inheritance_policy: 'none', inherit_names: [], overrides: {}, unset: [] },
    timeout_ms: 1000,
    output: { stdout: 'separate ordered frames', stderr: 'separate ordered frames' },
    cancel: 'runner_owned_process_containment',
  },
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function setup({ withPrerequisites = true } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'awos-cp-seal-'));
  const db = openArtifactTestDb(path.join(root, 'state.db'));
  db.prepare('insert into runs(id,phase,state) values(?,?,?)').run('run-1', 'review', 'waiting_review');
  const refs = {};
  for (const [type, id, bytes] of [
    ['agent_log', 'agent-log-1', Buffer.from('log')],
    ['diff', 'diff-1', Buffer.from('diff')],
    ['verification_result', 'verification-1', Buffer.from('verification')],
  ]) {
    const sha256 = hash(bytes);
    refs[type] = { artifact_id: id, sha256 };
    if (withPrerequisites)
      db.prepare(
        'insert into artifacts(id,run_id,type,content_location,sha256,size,sealed_at) values(?,?,?,?,?,?,?)',
      ).run(id, 'run-1', type, `objects/${sha256}`, sha256, bytes.length, new Date().toISOString());
  }
  const payload = Buffer.from('after\n');
  const pkg = buildChangePackage({
    baseRevision: '1'.repeat(40),
    objectFormat: 'sha1',
    resultTreeHash: '2'.repeat(40),
    changes: [
      {
        op: 'upsert',
        path: 'a.txt',
        mode: '100644',
        size: payload.length,
        sha256: hash(payload),
        bytes: payload,
      },
    ],
    evidence: refs,
    verificationInvocation,
  });
  return { root, db, store: await createArtifactStore(path.join(root, 'store')), pkg };
}
test('sealUniqueChangePackage requires all three sealed evidence artifacts before package sealing', async () => {
  const f = await setup({ withPrerequisites: false });
  await assert.rejects(
    () =>
      sealUniqueChangePackage({
        db: f.db,
        store: f.store,
        runId: 'run-1',
        artifactId: 'package-1',
        packageBytes: f.pkg.bytes,
      }),
    /missing sealed prerequisite agent_log/,
  );
  assert.equal(
    f.db.prepare("select count(*) count from artifacts where run_id=? and type='change_package'").get('run-1')
      .count,
    0,
  );
});
test('sealUniqueChangePackage seals one package and is idempotent for the same bytes before ReviewDecision', async () => {
  const f = await setup();
  const first = await sealUniqueChangePackage({
    db: f.db,
    store: f.store,
    runId: 'run-1',
    artifactId: 'package-1',
    packageBytes: f.pkg.bytes,
  });
  const second = await sealUniqueChangePackage({
    db: f.db,
    store: f.store,
    runId: 'run-1',
    artifactId: 'package-2',
    packageBytes: f.pkg.bytes,
  });
  assert.equal(first.sha256, f.pkg.sha256);
  assert.equal(second.artifactId, 'package-1');
  assert.equal(second.idempotent, true);
  assert.equal(
    f.db.prepare("select count(*) count from artifacts where run_id=? and type='change_package'").get('run-1')
      .count,
    1,
  );
});
test('sealUniqueChangePackage rejects a second different package and any reseal after ReviewDecision', async () => {
  const f = await setup();
  const first = await sealUniqueChangePackage({
    db: f.db,
    store: f.store,
    runId: 'run-1',
    artifactId: 'package-1',
    packageBytes: f.pkg.bytes,
  });
  const different = Buffer.from(f.pkg.bytes);
  different[different.length - 2] = different[different.length - 2] === 125 ? 124 : 125;
  await assert.rejects(
    () =>
      sealUniqueChangePackage({
        db: f.db,
        store: f.store,
        runId: 'run-1',
        artifactId: 'package-2',
        packageBytes: different,
      }),
    /existing Change Package/,
  );
  f.db
    .prepare(
      'insert into review_decisions(run_id,decision,change_package_artifact_id,change_package_sha256) values(?,?,?,?)',
    )
    .run('run-1', 'accept', 'package-1', first.sha256);
  await assert.rejects(
    () =>
      sealUniqueChangePackage({
        db: f.db,
        store: f.store,
        runId: 'run-1',
        artifactId: 'package-3',
        packageBytes: f.pkg.bytes,
      }),
    /ReviewDecision already exists/,
  );
});
test('sealUniqueChangePackage rejects manifest evidence refs that do not match sealed rows', async () => {
  const f = await setup();
  const parsed = JSON.parse(f.pkg.bytes.toString('utf8'));
  parsed.evidence.diff.sha256 = 'f'.repeat(64);
  await assert.rejects(
    () =>
      sealUniqueChangePackage({
        db: f.db,
        store: f.store,
        runId: 'run-1',
        artifactId: 'package-1',
        packageBytes: Buffer.from(JSON.stringify(parsed) + '\n'),
      }),
    /sealed prerequisite diff does not match package evidence/,
  );
});
