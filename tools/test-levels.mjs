import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const groups = {
  T0: ['conversation-edges', 'conversation-round', 'conversation-queue', 'change-package', 'verification-invocation', 'work-domain'],
  T1: [
    'api',
    'conversation-submit',
    'directory-picker',
    'real-execution',
    'review-store',
    'store',
    'work-journey',
    'work-organization',
    'work-recovery',
    'work-service',
    'work-slots',
  ],
  T2: [
    'conversation-branch',
    'conversation-queue-restart',
    'conversation-parallel',
    'conversation-delete',
    'artifact-crash-worker',
    'artifact-db',
    'artifact-reconciliation',
    'artifact-store',
    'change-package-replay',
    'change-package-seal',
    'delivery-integrity',
    'delivery-integrity-change-package',
    'git-result-tree',
    'ignored-tracked-package',
    'process',
    'real-preflight',
    'repository-marker',
    'verification',
    'verifier-import',
    'work-evaluation',
    'work-examples',
    'work-handoff',
    'work-launch',
    'work-link',
  ],
  T3: ['conversation-steer', 'codex-adapter', 'codex-app-server', 'work-driver-contract', 'work-interactions', 'work-output'],
};

const serverFile = (name) => `apps/server/test/${name}.test.mjs`;

export function serverTests(files = readdirSync('apps/server/test')) {
  const remaining = new Set(files.filter((file) => file.endsWith('.test.mjs')));
  const tests = {};
  for (const [level, names] of Object.entries(groups)) {
    for (const name of names) {
      if (!remaining.delete(name + '.test.mjs')) throw new Error(`测试文件缺失或重复分层 ${name}`);
    }
    tests[level] = names.map(serverFile);
  }
  if (remaining.size)
    throw new Error(`请在 tools/test-levels.mjs 中为新测试分层 ${[...remaining].join(', ')}`);
  return tests;
}

export const liveCases = {
  execution: {
    level: 'T4',
    file: 'fmvp-02.spec.mjs',
    grep: '(?:^| )accepted Windows profile: real output, reopen, cancel and owner-loss remain honest in UI$',
    worktree: true,
  },
  verification: {
    level: 'T4',
    file: 'fmvp-03.spec.mjs',
    grep: '(?:^| )explicit verification shows real streams, captured versions and read-only restart history$',
  },
  delivery: {
    level: 'T4',
    file: 'fmvp-04.spec.mjs',
    grep: '(?:^| )sealed review survives restart, accepts one package and downloads after Workspace deletion$',
    worktree: true,
    review: true,
  },
  attachment: {
    level: 'T4',
    file: 'studio-codex.spec.mjs',
    grep: '(?:^| )a local attachment is read and only the resulting file is delivered$',
    review: true,
  },
  revision: {
    level: 'T5',
    file: 'studio-codex.spec.mjs',
    grep: '(?:^| )local Codex produces a summary, then revises a file and retains it through cleanup and restart$',
    review: true,
  },
  mixed: {
    level: 'T5',
    file: 'studio-codex.spec.mjs',
    grep: '(?:^| )a mixed brief delivers an original illustration and a plan with checkable totals$',
    review: true,
  },
};

export function offlineEnvironment(env = process.env) {
  const clean = { ...env };
  for (const name of Object.keys(clean)) {
    if (/^WORKOS_(G[12]_EVIDENCE|TEST_LOCAL_CODEX|E2E_CASE)$/i.test(name)) delete clean[name];
  }
  return clean;
}

function requestedEnvironment(key, env) {
  if (!Object.hasOwn(liveCases, key)) throw new Error('请选择一个真实场景');
  const { review, file } = liveCases[key];
  if (!env.WORKOS_G1_EVIDENCE) throw new Error('缺少 WORKOS_G1_EVIDENCE');
  if (review && !env.WORKOS_G2_EVIDENCE) throw new Error('缺少 WORKOS_G2_EVIDENCE');
  const selected = offlineEnvironment(env);
  selected.WORKOS_G1_EVIDENCE = env.WORKOS_G1_EVIDENCE;
  if (review) selected.WORKOS_G2_EVIDENCE = env.WORKOS_G2_EVIDENCE;
  if (file === 'studio-codex.spec.mjs') selected.WORKOS_TEST_LOCAL_CODEX = '1';
  return selected;
}

export async function liveEnvironment(key, env = process.env, readAccess) {
  const selected = requestedEnvironment(key, env);
  const read = readAccess ?? (await import('../apps/server/dist/execution-profile.js')).readLocalAccess;
  const access = read(selected.WORKOS_G1_EVIDENCE, selected.WORKOS_G2_EVIDENCE);
  if (!access) throw new Error('本机 G1 验收证据不匹配');
  if (liveCases[key].review && !access.review) throw new Error('本机 G2 验收证据不匹配');
  if (liveCases[key].worktree && !access.profile.workspace_modes?.includes('worktree'))
    throw new Error('本机 G1 验收证据未覆盖 worktree');
  return selected;
}

function run(args, env) {
  execFileSync(process.execPath, args, { env, stdio: 'inherit', windowsHide: true });
}

export function runLevel(args, env = process.env, node = run) {
  const [level, key, flag] = args;
  const tests = serverTests();
  const offline = offlineEnvironment(env);
  if (args.length === 1 && level === '--list') {
    for (const [name, files] of Object.entries(groups)) console.log(name, files.join(', '));
    console.log('T1 另含离线浏览器测试，T2 另含 runner 测试');
    console.log('preflight 仅运行 G1 离线契约、runner 和 T3');
    for (const [name, item] of Object.entries(liveCases)) console.log(item.level, name, '--live', item.file);
    return;
  }
  if (args.length === 3 && flag === '--live' && liveCases[key]?.level === level) {
    const live = requestedEnvironment(key, env);
    node(['--run', 'build'], offline);
    node(['tools/test-e2e.mjs', '--live', key], live);
    return;
  }
  if (args.length !== 1 || !(Object.hasOwn(tests, level) || level === 'preflight'))
    throw new Error('请用 --list 查看测试分层，T4 和 T5 需要指定单个场景和 --live');

  const preflight = level === 'preflight';
  if (level !== 'T0') node(['--run', level === 'T3' || preflight ? 'build:server' : 'build'], offline);
  const files = preflight
    ? [...['real-execution', 'real-preflight', 'api'].map(serverFile), ...tests.T3]
    : tests[level];
  node(['--test', ...files], offline);
  if (level === 'T2' || preflight) node(['--run', 'test:runner'], offline);
  if (level === 'T1') node(['tools/test-e2e.mjs'], offline);
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    runLevel(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = error.status || 1;
  }
}
