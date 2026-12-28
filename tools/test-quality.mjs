import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { affectedChecks } from './check.mjs';

test('the shared workbench runs both browser suites, independent edits stay focused', () => {
  assert.deepEqual(affectedChecks(['apps/web/src/studio-handoff.tsx']), ['studio']);
  assert.deepEqual(affectedChecks(['apps/web/src/studio-handoff.css']), ['studio']);
  assert.deepEqual(affectedChecks(['apps/web/src/run-evidence.tsx']), ['engineering']);
  for (const entry of [
    'index.html',
    'src/studio.tsx',
    'src/studio-view.tsx',
    'src/studio.css',
    'src/studio-request.ts',
    'src/studio-grouping.ts',
    'src/studio-organization.tsx',
    'src/studio-organization.css',
    'src/main.tsx',
    'src/style.css',
    'src/workbench-navigation.ts',
  ]) {
    assert.deepEqual(affectedChecks(['apps/web/' + entry]), ['studio', 'engineering'], entry);
  }
  assert.deepEqual(affectedChecks(['apps/server/test/store.test.mjs']), ['server']);
  assert.deepEqual(affectedChecks(['tests/e2e/studio-journey.spec.mjs']), ['studio']);
  for (const changed of [
    'apps/server/src/work-contract.ts',
    'apps/web/src/new-view.ts',
    'tools/build-web.mjs',
    'package-lock.json',
  ]) {
    assert.deepEqual(affectedChecks([changed]), ['server', 'studio', 'engineering'], changed);
  }
  assert.deepEqual(affectedChecks([]), []);
});

test('the project lint rules reject cross-layer shortcuts and allow contract consumers', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'workos-quality-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (path, source) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), source);
  };
  for (const file of ['.oxlintrc.json', 'tools/oxlint-work.mjs']) cpSync(resolve(file), join(cwd, file));
  const lint = () => {
    const command = spawnSync(
      process.execPath,
      [resolve('node_modules/oxlint/bin/oxlint'), '-f', 'json', 'apps', 'tests'],
      {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 30000,
      },
    );
    assert.ifError(command.error);
    assert.ok(command.stdout.startsWith('{'), command.stderr || command.stdout);
    return { status: command.status, diagnostics: JSON.parse(command.stdout).diagnostics };
  };
  write(
    'apps/web/src/screen.ts',
    "import type {WorkResult} from '../../server/src/work-contract'; export type Reply = WorkResult;",
  );
  write('apps/web/src/button.ts', 'export const canAccept = data => data.actions.includes("accept");');
  write(
    'apps/web/src/notice.ts',
    'export const display = ({notice}) => notice === "" ? null : notice.trim();',
  );
  write(
    'apps/server/src/work-domain.ts',
    "import { type WorkState } from './work-contract.js'; export type State = WorkState;",
  );
  write(
    'apps/server/src/work-service.ts',
    "import { WorkStore } from './work-store.js'; export const storage = WorkStore;",
  );
  write('tests/e2e/example.spec.mjs', "import { test } from '@playwright/test'; test('ok', () => {});");
  assert.deepEqual(lint(), { status: 0, diagnostics: [] });

  const invalid = {
    'apps/web/src/direct.ts': "import { Store } from '../../server/src/store'; export const db = Store;",
    'apps/web/src/files.ts': "export const read = () => import('node:fs');",
    'apps/web/src/copy.ts':
      "export const locked = data => data.blockers.some(reason => reason.includes('G2'));",
    'apps/web/src/message.ts': 'export const blocked = ({blockers}) => blockers.includes("禁止操作");',
    'apps/web/src/notice.ts': 'export const blocked = ({notice}) => notice?.includes("不能验收");',
    'apps/web/src/label.ts': 'export const canApprove = data => data.notice === "可以验收";',
    'apps/server/src/work-domain.ts': "import { Store } from './store.js'; export const db = Store;",
    'apps/web/src/umbrella.ts': "export { Store } from '@workos/server';",
    'apps/server/src/cycle-a.ts': "import './cycle-b';",
    'apps/server/src/cycle-b.ts': "import './cycle-a';",
    'apps/server/src/work-contract.ts': "export { RealExecutor } from './real-executor.js';",
    'apps/server/src/work-service.ts':
      "import { codexInvocation } from './codex-adapter.js'; export const start = codexInvocation;",
    'apps/server/src/mock-executor.ts':
      "import { spawn } from 'node:child_process'; export const start = spawn;",
    'apps/server/src/types.ts': 'export const echo = (value: any) => value;',
    'tests/e2e/example.spec.mjs': "import { test } from '@playwright/test'; test.only('bad', () => {});",
    'tests/e2e/sleep.spec.mjs': 'export const next = page => page.waitForTimeout(4000);',
  };
  for (const [file, source] of Object.entries(invalid)) write(file, source);
  const result = lint();
  assert.equal(result.status, 1);
  const flagged = new Set(result.diagnostics.map((d) => d.filename.replaceAll('\\', '/')));
  assert.deepEqual([...flagged].sort(), Object.keys(invalid).sort());
});
