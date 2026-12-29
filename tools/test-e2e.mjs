import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { liveCases, liveEnvironment, offlineEnvironment } from './test-levels.mjs';

// shortcut: plain .mjs tests avoid Playwright 1.52's loader hang on Node 24; revisit before adding TS tests/config.
const cli = fileURLToPath(new URL('../node_modules/@playwright/test/cli.js', import.meta.url));
function run(args, env, json = false) {
  const result = spawnSync(process.execPath, [cli, 'test', ...args], {
    stdio: json ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
    env: { ...env, PW_DISABLE_TS_ESM: '1' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (json && result.stdout) console.error(result.stdout);
    process.exit(result.status ?? 1);
  }
  if (json) return JSON.parse(result.stdout).stats;
}

const args = process.argv.slice(2);
const offline = offlineEnvironment();
if (args[0] !== '--live') {
  run(args, offline);
} else {
  const [, key, flag] = args;
  if (!Object.hasOwn(liveCases, key) || args.length > 3 || (args.length === 3 && flag !== '--list')) {
    throw new Error('请指定一个已登记的真实场景，查看 node tools/test-levels.mjs --list。');
  }
  const selected = { WORKOS_E2E_CASE: key };
  const config = ['--config', 'tools/playwright-live.config.mjs', '--reporter=json'];
  const stats = run([...config, '--list'], { ...offline, ...selected }, true);
  if (stats.skipped !== 1) throw new Error('真实场景必须恰好匹配一条测试。');
  if (flag === '--list') {
    console.log(key, liveCases[key].file, '已匹配 1 条，未执行。');
  } else {
    const env = await liveEnvironment(key);
    const result = run(config, { ...env, ...selected }, true);
    if (result.expected !== 1 || result.skipped !== 0) throw new Error('真实场景未通过或被跳过。');
    console.log(key, '真实场景通过。');
  }
}
