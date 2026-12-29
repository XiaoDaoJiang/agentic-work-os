import { chromium, defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { liveCases } from './tools/test-levels.mjs';

const chrome = join(process.env.ProgramFiles ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe');
const executablePath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (process.platform === 'win32' && !existsSync(chromium.executablePath()) && existsSync(chrome)
    ? chrome
    : undefined);

export default defineConfig({
  testDir: 'tests/e2e',
  testIgnore: [...new Set(Object.values(liveCases).map(({ file }) => '**/' + file))],
  timeout: 30000,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    browserName: 'chromium',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: { executablePath },
  },
});
