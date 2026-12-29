import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildChangePackage, validateChangePackageBytes } from '../runtime/change-package.mjs';

const sha = (ch) => ch.repeat(64);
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
const evidence = {
  agent_log: { artifact_id: 'agent-log-1', sha256: sha('a') },
  diff: { artifact_id: 'diff-1', sha256: sha('b') },
  verification_result: { artifact_id: 'verification-1', sha256: sha('c') },
};
function sampleChanges() {
  const bytes = Buffer.from([0, 1, 2, 255]);
  return [
    {
      op: 'upsert',
      path: '中文.bin',
      mode: '100644',
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes,
    },
    { op: 'delete', path: 'old.txt' },
    {
      op: 'upsert',
      path: 'exec.sh',
      mode: '100755',
      size: 4,
      sha256: createHash('sha256').update(Buffer.from('run\n')).digest('hex'),
      bytes: Buffer.from('run\n'),
    },
  ];
}
function build(overrides = {}) {
  return buildChangePackage({
    baseRevision: '1'.repeat(40),
    objectFormat: 'sha1',
    resultTreeHash: '2'.repeat(40),
    changes: sampleChanges(),
    evidence,
    verificationInvocation,
    ...overrides,
  });
}

test('buildChangePackage produces deterministic sorted bytes with sealed evidence and payload metadata', () => {
  const first = build();
  const second = build({ changes: sampleChanges().reverse() });
  assert.deepEqual(second.bytes, first.bytes);
  assert.equal(second.sha256, first.sha256);
  assert.deepEqual(
    first.manifest.entries.map((e) => [e.op, e.path]),
    [
      ['upsert', 'exec.sh'],
      ['delete', 'old.txt'],
      ['upsert', '中文.bin'],
    ],
  );
  assert.deepEqual(first.manifest.evidence, evidence);
  const binary = first.manifest.entries.find((e) => e.path === '中文.bin');
  assert.equal(binary.size, 4);
  assert.equal(binary.content_base64, Buffer.from([0, 1, 2, 255]).toString('base64'));
  assert.equal(validateChangePackageBytes(first.bytes).format, 'change-package-v0');
});
test('validateChangePackageBytes rejects duplicate paths before replay', () => {
  const built = build();
  const manifest = JSON.parse(built.bytes.toString('utf8'));
  manifest.entries.push({ ...manifest.entries[0] });
  assert.throws(
    () => validateChangePackageBytes(Buffer.from(JSON.stringify(manifest) + '\n')),
    /duplicate package path/,
  );
});
test('validateChangePackageBytes rejects malformed JSON and payload tampering', () => {
  assert.throws(() => validateChangePackageBytes(Buffer.from('{oops')), /valid UTF-8 JSON/);
  const built = build();
  const manifest = JSON.parse(built.bytes.toString('utf8'));
  const upsert = manifest.entries.find((e) => e.op === 'upsert');
  upsert.content_base64 = Buffer.from('tampered').toString('base64');
  assert.throws(
    () => validateChangePackageBytes(Buffer.from(JSON.stringify(manifest) + '\n')),
    /payload size or sha256 mismatch/,
  );
});
test('validateChangePackageBytes requires the three sealed evidence references and a valid verification contract', () => {
  const built = build();
  const missing = JSON.parse(built.bytes.toString('utf8'));
  delete missing.evidence.diff;
  assert.throws(
    () => validateChangePackageBytes(Buffer.from(JSON.stringify(missing) + '\n')),
    /evidence.diff/,
  );
  const invalid = JSON.parse(built.bytes.toString('utf8'));
  invalid.verification_invocation.verification_invocation_v0.cwd_binding = 'caller';
  assert.throws(() => validateChangePackageBytes(Buffer.from(JSON.stringify(invalid) + '\n')), /cwd_binding/);
});

test('package rejects platform aliases and ancestor upserts before any replay', () => {
  for (const file of [
    '.git/config',
    'x/.GIT/config',
    '../bad',
    'a/./b',
    'a//b',
    'a/NUL.txt',
    'a/file.',
    'a/file ',
    'C:evil',
    'a/CON',
    'a/COM1.txt',
    'x\u0001',
  ]) {
    assert.throws(() => build({ changes: [{ op: 'delete', path: file }] }), /path|alias/);
  }
  assert.throws(
    () =>
      build({
        changes: [
          { op: 'delete', path: 'Case' },
          { op: 'delete', path: 'case' },
        ],
      }),
    /alias/,
  );
  assert.throws(
    () =>
      build({
        changes: [
          { op: 'delete', path: 'Dir/a' },
          { op: 'delete', path: 'dir/b' },
        ],
      }),
    /alias/,
  );
  const changes = sampleChanges();
  changes[0].path = 'exec.sh/child';
  assert.throws(() => build({ changes }), /ancestor/);
});
