import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestService } from '../../../tools/test-service.mjs';

test('local launcher opens a private service in demo mode when supplied evidence is absent', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-launch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  process.env.WORKOS_G1_EVIDENCE = join(dir, 'missing.json');
  process.env.WORKOS_G2_EVIDENCE = join(dir, 'missing.json');
  const app = await startTestService(dir, 0, 'tools/start-work.mjs');
  try {
    assert.equal(new URL(app.origin).hostname, '127.0.0.1');
    const capabilities = await (await fetch(app.origin + '/api/capabilities')).json();
    assert.equal(capabilities.real_execution, false);
    assert.equal(capabilities.accept, false);
    const list = await (await fetch(app.origin + '/api/works')).json();
    assert.deepEqual(list.works, []);
    assert.equal(list.examples.length, 8);
  } finally {
    await app.stop();
  }
});
