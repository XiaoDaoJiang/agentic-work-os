import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { codexInvocation } from '../dist/codex-adapter.js';

for (const [model, text] of [['success','hello'], ['work-result','给你的最终回答。']]) {
  test('Codex delivers one final response, without progress notes: ' + model, t => {
    const cwd = mkdtempSync(join(tmpdir(), 'work-answer-'));
    t.after(() => rmSync(cwd, {recursive:true, force:true}));
    const executable = fileURLToPath(new URL('./fixtures/codex-app-server.mjs', import.meta.url));
    const invocation = codexInvocation(cwd, 'literal fixture prompt', model, executable);
    const result = spawnSync(invocation.program, invocation.argv, {cwd, encoding:'utf8', windowsHide:true, timeout:15000});
    assert.equal(result.status, 0);
    const events = result.stdout.trim().split('\n').map(JSON.parse);
    assert.deepEqual(events.filter(row => row.type === 'answer').map(row => row.text), [text]);
  });
}
