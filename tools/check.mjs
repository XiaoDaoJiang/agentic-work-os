import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { offlineEnvironment } from './test-levels.mjs';
import { fileURLToPath } from 'node:url';

const suites = ['server', 'studio', 'engineering'];

export function affectedChecks(files) {
  const needed = new Set();
  for (const file of files) {
    if (file.startsWith('apps/server/test/')) needed.add('server');
    else if (
      /^apps\/web\/(index\.html|src\/(main\.tsx|style\.css|workbench-navigation\.ts|studio(-organization)?\.(tsx|css)|studio-view\.tsx|studio-(request|grouping)\.ts))$/.test(
        file,
      )
    ) {
      needed.add('studio');
      needed.add('engineering');
    } else if (/^(apps\/web\/src\/studio-|tests\/e2e\/studio-)/.test(file)) {
      needed.add('studio');
    } else if (
      file === 'apps/web/src/run-evidence.tsx' ||
      /^tests\/e2e\/(fmvp-|workbench\.|session-readiness\.)/.test(file)
    )
      needed.add('engineering');
    else return suites;
  }
  return suites.filter((name) => needed.has(name));
}

function changes(base) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trimEnd();
  const ref = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}');
  const roots = [
    'apps',
    'tools',
    'tests/e2e',
    '.node-version',
    'package.json',
    'package-lock.json',
    'playwright.config.mjs',
    '.oxlintrc.json',
    '.oxfmtrc.json',
    '.github/workflows/quality.yml',
  ];
  const diff = git('diff', '--no-renames', '--name-status', '-z', ref, '--', ...roots).split('\0');
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z', '--', ...roots)
    .split('\0')
    .filter(Boolean);
  const files = [...untracked],
    added = [...untracked];
  for (let i = 0; i + 1 < diff.length; i += 2) {
    files.push(diff[i + 1]);
    if (diff[i] === 'A') added.push(diff[i + 1]);
  }
  return { files, added: added.filter((file) => /^(apps|tools|tests)\/.*\.(m?[jt]sx?|css)$/.test(file)) };
}

function run(...args) {
  const child = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    windowsHide: true,
    env: offlineEnvironment(),
  });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}

function check(args) {
  if (
    args.length &&
    !(args.length === 1 && args[0] === '--all') &&
    !(args.length === 2 && args[0] === '--base')
  ) {
    throw new Error('Use npm run check or npm run check:changed -- --base <ref>');
  }
  const all = args[0] === '--all';
  const { files, added } = all ? { files: [], added: [] } : changes(args[1] ?? 'HEAD');
  const selected = all ? suites : affectedChecks(files);
  console.log('离线检查 · lint、格式、规则自测、类型', selected.join(' · '));
  run('--run', 'lint');
  run('--run', 'fmt:check');
  if (added.length) run('node_modules/oxfmt/bin/oxfmt', '--check', ...added);
  run('--run', 'test:quality');
  run('--test', 'tools/test-levels.test.mjs');
  run('--run', 'typecheck');
  if (!selected.length) return;
  run('--run', 'build');
  run('--test', 'tools/test-routing.test.mjs');
  if (selected.includes('server')) {
    run('tools/test-server.mjs');
    run('--run', 'test:runner');
  }
  const studio = selected.includes('studio'),
    code = selected.includes('engineering');
  if (studio || code)
    run(
      'tools/test-e2e.mjs',
      ...(studio === code ? [] : [studio ? 'studio-' : 'fmvp-|workbench\\.|session-readiness\\.']),
    );
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
  check(process.argv.slice(2));
