import { expect, test } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createApplication } from '../../apps/server/dist/app.js';

for (const width of [1280, 1440]) {
  test(
    'a second agent can use a temporary read-only link, then lose access at ' + width,
    async ({ page }, info) => {
      const dir = mkdtempSync(join(tmpdir(), 'work-link-'));
      const service = await createApplication({
        databasePath: join(dir, 'work.db'),
        port: 0,
        intervalMs: 40,
        staticDir: resolve('apps/web/dist'),
      });
      const btn = (name) => page.getByRole('button', { name, exact: true });
      try {
        await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
        await page.goto(service.origin);
        const goal = '整理活动的雨天方案。'.repeat(70);
        await page.locator('#instruction').fill(goal);
        await btn('开始演示').click();
        await btn('确认演示').waitFor();
        await btn('交接与轨迹').click();
        await page.getByText('临时授权给本机 Agent', { exact: true }).click({ timeout: 4000 });
        const saved = page.waitForEvent('download');
        await btn('生成只读关联').click();
        const path = join(dir, 'read.awlink');
        await (await saved).saveAs(path);
        const dialog = page.getByRole('dialog', { name: '交接与轨迹' });
        await expect(dialog.getByText(/已生成关联文件/)).toBeInViewport({ ratio: 1 });
        await expect(dialog.locator('code')).toBeInViewport({ ratio: 1 });
        await expect(dialog.locator('footer')).toContainText('离线副本，无法撤回');
        await expect(dialog.locator('footer')).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: info.outputPath('temporary.png') });
        const run = async () => {
          const r = await promisify(execFile)(
            process.execPath,
            [resolve('tools/aw.mjs'), 'current', '--link', path],
            { windowsHide: true },
          ).catch((error) => error);
          return JSON.parse(r.stdout);
        };
        expect((await run()).goal).toBe(goal);
        await page.reload();
        await btn('交接与轨迹').click();
        await page.getByText('临时授权给本机 Agent', { exact: true }).click();
        await btn('撤回授权').click();
        await expect(page.getByText('已撤回，旧关联不能再读取。')).toBeVisible();
        expect((await run()).status).toBe('unavailable');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      } finally {
        await service.close();
      }
    },
  );
}
