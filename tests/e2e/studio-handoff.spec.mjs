import { test, expect } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createApplication } from '../../apps/server/dist/app.js';

for (const width of [1280, 1440]) {
  test(
    'handoff previews one attempt and downloads only after consent at ' + width,
    async ({ page }, info) => {
      const root = mkdtempSync(join(tmpdir(), 'workos-share-'));
      const app = await createApplication({
        databasePath: join(root, 'db.sqlite'),
        port: 0,
        intervalMs: 25,
        staticDir: resolve('apps/web/dist'),
      });
      const button = (name) => page.getByRole('button', { name, exact: true });
      const writes = [];
      page.on('request', (r) => {
        if (r.method() === 'POST') writes.push(new URL(r.url()).pathname.split('/').at(-1));
      });
      async function receive() {
        const save = page.waitForEvent('download');
        await button('下载交接包').click();
        const file = await save;
        const pack = JSON.parse(readFileSync(await file.path(), 'utf8'));
        expect(file.suggestedFilename()).toBe('工作交接-第' + pack.snapshot.attemptNumber + '次.aw.json');
        return pack;
      }
      try {
        await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
        await page.goto(app.origin);
        await page.locator('.example-grid button').first().click();
        await button('开始演示').click();
        await button('继续修改').click();
        await page.locator('#revision').fill('改成表格');
        await button('开始修改（演示）').click();
        await button('确认演示').click();
        await expect(button('确认演示')).toHaveCount(0);
        const open = button('交接与轨迹');
        await expect(open).toBeVisible();
        await open.press('Enter');
        const panel = page.getByRole('dialog', { name: '交接与轨迹' });
        await expect(panel).toContainText('改成表格');
        await expect(panel).toContainText('起稿版本');
        await expect(panel.getByText('第 1 次', { exact: true })).toBeVisible();
        await expect(panel).toContainText('演示已确认');
        await expect(panel).toContainText('无法撤回');
        const attached = page.getByRole('checkbox', { name: '附上这版成果' });
        await expect(attached).not.toBeChecked();
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);
        await expect(open).toBeFocused();
        expect(writes).toEqual(['works', 'revise', 'accept']);
        await open.click();
        const preview = await receive();
        expect(preview.snapshot.revision).toBe(2);
        expect(preview.snapshot.attemptNumber).toBe(2);
        expect(preview.snapshot.parentVersion).toBe(1);
        expect(preview.results).toEqual({});
        expect(writes).toEqual(['works', 'revise', 'accept']);
        if (!(await panel.isVisible())) await open.click();
        await attached.check();
        await page.screenshot({ path: info.outputPath('explicit.png') });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const pack = await receive();
        expect(writes).toEqual(['works', 'revise', 'accept', 'handoff']);
        expect(pack.results[pack.snapshot.attemptId].summary).toContain('| 要点 |');
        if (await panel.isVisible()) await button('关闭交接').click();
        await page.getByRole('link', { name: /第 1 次/ }).click();
        await open.click();
        await expect(panel).toContainText('第 1 次');
        const first = await receive();
        expect(first.snapshot.attemptId).toBe(pack.snapshot.parentRunId);
        expect(first.snapshot.attemptNumber).toBe(1);
        expect(first.snapshot.parentVersion).toBeUndefined();
        if (await panel.isVisible()) await button('关闭交接').click();
        await page.route('**/handoff?*', (r) => r.abort(), { times: 1 });
        await open.click();
        await button('重新读取交接信息').click();
        await expect(panel).toContainText('第 1 次');
        await attached.check();
        await page.route('**/handoff', (r) =>
          r.fulfill({ status: 409, json: { code: 'WORK_ACTION_UNAVAILABLE', message: '交付资格已变化' } }),
        );
        const unexpected = [];
        page.on('download', (d) => unexpected.push(d.suggestedFilename()));
        await button('下载交接包').click();
        await expect(panel).toContainText('交付资格已变化');
        expect(unexpected).toEqual([]);
      } finally {
        await page.close();
        await app.close();
        rmSync(root, { recursive: true, force: true, maxRetries: 3 });
      }
    },
  );
}
