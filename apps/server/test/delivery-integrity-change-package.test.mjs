import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { captureWorkspaceVersion } from '../runtime/git-result-tree.mjs';
import { buildChangePackage, validateChangePackageBytes } from '../runtime/change-package.mjs';
import { replayChangePackage } from '../runtime/change-package-replay.mjs';
import { openArtifactTestDb } from './fixtures/artifact-db.mjs';
import { createArtifactStore } from '../runtime/artifact-store.mjs';
import { sealUniqueChangePackage } from '../runtime/change-package-seal.mjs';
import { computeDeliveryIntegrity } from '../runtime/delivery-integrity.mjs';
const execFileAsync = promisify(execFile);
const hash = (b) => createHash('sha256').update(b).digest('hex');
async function git(cwd, args) {
  const { stdout = '' } = await execFileAsync('git', args, { cwd, encoding: 'utf8' });
  return stdout.trim();
}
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
test('F-10 healthy delivery can be proven with the real Change Package validator and clean-checkout replay', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'awos-delivery-real-cp-'));
  const seed = path.join(root, 'seed');
  await execFileAsync('git', ['init', seed]);
  await git(seed, ['config', 'user.email', 'm0@example.invalid']);
  await git(seed, ['config', 'user.name', 'M0']);
  await writeFile(path.join(seed, 'a.txt'), 'before\n');
  await git(seed, ['add', '-A']);
  await git(seed, ['commit', '-m', 'base']);
  const baseRevision = await git(seed, ['rev-parse', 'HEAD']);
  const workspace = path.join(root, 'workspace');
  await execFileAsync('git', ['-c', 'core.autocrlf=false', 'clone', seed, workspace]);
  await writeFile(path.join(workspace, 'a.txt'), 'after\n');
  await writeFile(path.join(workspace, 'new.bin'), Buffer.from([1, 2, 3]));
  const tree = await captureWorkspaceVersion({ workspace, baseRevision });
  const changes = tree.entries;
  const refs = {};
  for (const [type, id, bytes] of [
    ['agent_log', 'log-1', Buffer.from('log')],
    ['diff', 'diff-1', Buffer.from('diff')],
    ['verification_result', 'verify-1', Buffer.from('verify')],
  ])
    refs[type] = { artifact_id: id, sha256: hash(bytes) };
  const pkg = buildChangePackage({
    baseRevision,
    objectFormat: tree.objectFormat,
    resultTreeHash: tree.resultTreeHash,
    changes,
    evidence: refs,
    verificationInvocation,
  });
  const store = await createArtifactStore(path.join(root, 'store'));
  const db = openArtifactTestDb(path.join(root, 'state.db'));
  db.prepare('insert into runs(id,phase,state) values(?,?,?)').run('run-1', 'complete', 'completed');
  for (const [type, ref] of Object.entries(refs))
    db.prepare(
      'insert into artifacts(id,run_id,type,content_location,sha256,size,sealed_at) values(?,?,?,?,?,?,?)',
    ).run(ref.artifact_id, 'run-1', type, `prior/${ref.sha256}`, ref.sha256, 1, new Date().toISOString());
  const sealed = await sealUniqueChangePackage({
    db,
    store,
    runId: 'run-1',
    artifactId: 'pkg-1',
    packageBytes: pkg.bytes,
  });
  db.prepare(
    'insert into review_decisions(run_id,decision,change_package_artifact_id,change_package_sha256) values(?,?,?,?)',
  ).run('run-1', 'accept', sealed.artifactId, sealed.sha256);
  await rm(workspace, { recursive: true, force: true });
  let replayCounter = 0;
  const result = await computeDeliveryIntegrity({
    store,
    db,
    runId: 'run-1',
    manifestValidator: async (bytes) => {
      validateChangePackageBytes(bytes);
      return true;
    },
    replayValidator: async (bytes) => {
      const checkout = path.join(root, `replay-${replayCounter++}`);
      await execFileAsync('git', ['-c', 'core.autocrlf=false', 'clone', seed, checkout]);
      await replayChangePackage({ bytes, checkout });
      return true;
    },
  });
  assert.equal(result.value, 'healthy');
  assert.deepEqual(result.reasonCodes, []);
  db.close();
});
