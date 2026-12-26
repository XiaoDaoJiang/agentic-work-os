import { existsSync, readFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = resolve(root, 'verification-output');
const review = resolve(local, 'current/g2.json');
const open = process.argv.includes('--open');
const port = Number(process.env.WORKOS_PORT ?? 4317);
const url = 'http://127.0.0.1:' + port;

function openPage() {
  console.log('工作台地址  ' + url);
  execFile('explorer.exe', [url], { windowsHide: true }, () => {});
}

async function alreadyRunning() {
  try {
    const response = await fetch(url + '/api/health', {
      redirect: 'error',
      signal: AbortSignal.timeout(1200),
    });
    const health = await response.json();
    return health.status === 'ok' && health.execution_mode === 'mock' && health.schema_version === 11;
  } catch {
    return false;
  }
}

function loadLocalEvidence() {
  if (process.env.WORKOS_G1_EVIDENCE || process.env.WORKOS_G2_EVIDENCE || !existsSync(review)) return;
  try {
    const { g1_evidence_path: execution } = JSON.parse(readFileSync(review, 'utf8'));
    if (typeof execution !== 'string' || !isAbsolute(execution)) return;
    const name = relative(local, execution);
    if (isAbsolute(name) || name.startsWith('..') || !existsSync(execution)) return;
    process.env.WORKOS_G1_EVIDENCE = execution;
    process.env.WORKOS_G2_EVIDENCE = review;
  } catch {
    console.warn('本机检查记录不可读，仍可使用演示。');
  }
}

if (open && (await alreadyRunning())) {
  openPage();
} else {
  if (open || !existsSync(resolve(root, 'apps/web/dist/studio.html'))) {
    const build = spawnSync(process.execPath, ['--run', 'build'], {
      cwd: root,
      stdio: 'inherit',
      windowsHide: true,
    });
    if (build.status !== 0) throw new Error('工作台构建失败，请检查 Node.js 和项目依赖。');
  }
  process.env.WORKOS_DATA_DIR ??= resolve(root, '.workos/home');
  loadLocalEvidence();
  await import('../apps/server/dist/main.js');
  if (open && !process.exitCode) {
    openPage();
    console.log('使用时请保留这个窗口。按 Ctrl+C 停止服务，已保存的工作会保留。');
  }
}
