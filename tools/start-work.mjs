import { existsSync, readFileSync } from 'node:fs';
import { delimiter, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { execFile, spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = resolve(root, 'verification-output');
const review = resolve(local, 'current/g2.json');
const {
  values: { open, annotate, root: roots },
} = parseArgs({
  options: {
    open: { type: 'boolean' },
    annotate: { type: 'boolean', default: false },
    root: { type: 'string', multiple: true },
  },
});
if (roots) {
  if (roots.some((path) => !isAbsolute(path) || path.includes(delimiter))) {
    console.error(`每个 --root 需要一个不含“${delimiter}”的绝对路径。多个目录请重复使用 --root。`);
    process.exit(1);
  }
  process.env.WORKOS_WORKSPACE_ROOTS = roots.join(delimiter);
}
const port = Number(process.env.WORKOS_PORT ?? (annotate ? 4318 : 4317));
process.env.WORKOS_PORT = String(port);
const url = 'http://127.0.0.1:' + port;
const customData = process.env.WORKOS_DATA_DIR;
process.env.WORKOS_DATA_DIR = customData
  ? resolve(customData, annotate ? '.annotate' : '.')
  : resolve(root, annotate ? '.workos/annotate' : '.workos/home');

function showPage() {
  if (annotate) console.log('标注模式 · 仅演示，使用独立数据目录');
  console.log('工作台地址  ' + url);
  if (!open) return;
  const [command, ...args] = {
    win32: ['rundll32.exe', 'url.dll,FileProtocolHandler'],
    darwin: ['open'],
  }[process.platform] ?? ['xdg-open'];
  execFile(command, [...args, url], { windowsHide: true }, (error) => {
    if (error) console.warn('无法自动打开浏览器，请手动访问上面的地址。');
  });
}

async function existingInstance() {
  try {
    const response = await fetch(url + '/api/health', {
      redirect: 'error',
      signal: AbortSignal.timeout(1200),
    });
    const health = await response.json();
    if (
      response.ok &&
      health.status === 'ok' &&
      health.execution_mode === 'mock' &&
      health.schema_version === 12 &&
      (health.annotate === true) === annotate &&
      health.instance
    ) {
      const { workInstance } = await import('../apps/server/dist/work-instance.js');
      if (health.instance !== workInstance(resolve(process.env.WORKOS_DATA_DIR, 'workos.sqlite')))
        return 'other';
      const { workspaceRoots, workspaceRootsId } = await import('../apps/server/dist/directory-picker.js');
      if (health.workspace_roots_id === workspaceRootsId(workspaceRoots())) return 'same';
    }
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return 'free';
  }
  return 'other';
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

const instance = port === 0 ? 'free' : await existingInstance();
if (instance === 'other') {
  console.error(`无法确认端口 ${port} 对应的是这份工作台。请检查原窗口，或用 WORKOS_PORT 指定其他端口。`);
  process.exitCode = 1;
} else if (instance === 'same') {
  showPage();
} else {
  if (port !== 0 || !existsSync(resolve(root, 'apps/web/dist/index.html'))) {
    const build = spawnSync(process.execPath, ['--run', 'build'], {
      cwd: root,
      stdio: 'inherit',
      windowsHide: true,
    });
    if (build.status !== 0) throw new Error('工作台构建失败，请检查 Node.js 和项目依赖。');
  }
  if (!annotate) loadLocalEvidence();
  await import('../apps/server/dist/main.js');
  if (port !== 0 && !process.exitCode) {
    showPage();
    console.log('使用时请保留这个窗口。按 Ctrl+C 停止服务，已保存的工作会保留。');
  }
}
