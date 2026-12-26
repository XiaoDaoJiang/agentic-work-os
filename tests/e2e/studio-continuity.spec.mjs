import { test, expect } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '../../apps/server/dist/app.js';

for (const width of [1280, 1440]) {
  test('a third revision can retain conditions while using the first draft at ' + width, async ({ page }) => {
    const app = await createApplication({
      port: 0,
      intervalMs: 60,
      databasePath: join(mkdtempSync(join(tmpdir(), 'workos-continuity-')), 'work.sqlite'),
      staticDir: resolve('apps/web/dist'),
    });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const edit = button('继续修改');
    const field = page.getByRole('textbox', { name: '这次想改什么？' });
    const requirements = page.getByRole('textbox', { name: '沿用的要求' });
    const once = page.getByRole('checkbox', { name: '这条修改只用于本次' });
    const start = button('开始修改（演示）');
    const source = page.getByRole('combobox', { name: '起稿版本' });
    const budget = '后续预算不得超过五百元';
    const sent = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/revise')) sent.push(request.postDataJSON());
    });
    try {
      await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
      await page.goto(app.origin);
      await page.locator('#instruction').fill('准备读书会');
      await button('开始演示').click();
      await edit.click();
      await field.fill(budget);
      await start.click();
      await edit.click();
      await page.getByText(/起稿版本与沿用要求/).click();
      await expect(requirements).toHaveValue(budget);
      await source.selectOption({ label: '第 1 次' });
      await requirements.fill('甲'.repeat(4001));
      await field.fill('增加雨天安排');
      await expect(start).toBeDisabled();
      await expect(requirements).toHaveValue('甲'.repeat(4001));
      await requirements.fill('预算改成三百元');
      await once.check();
      await page.reload();
      await edit.press('Enter');
      await page.getByText(/起稿版本与沿用要求/).click();
      await expect(field).toHaveValue('增加雨天安排');
      await expect(source).toHaveValue(sent[0].runId);
      await expect(requirements).toHaveValue('预算改成三百元');
      await expect(once).toBeChecked();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await field.press('Control+Enter');
      await expect(page.getByRole('link', { name: /第 3 次/ })).toBeVisible();
      expect(sent).toHaveLength(2);
      expect(sent[1]).toMatchObject({
        sourceRunId: sent[0].runId,
        once: true,
        requirements: '预算改成三百元',
      });
      expect(sent[1].runId).not.toBe(sent[0].runId);
      await expect(page.getByText('从第 1 次成果起稿')).toBeVisible();
      await edit.click();
      await page.getByText(/起稿版本与沿用要求/).click();
      await expect(requirements).toHaveValue('预算改成三百元');
      await button('清空沿用要求').click();
      await expect(requirements).toHaveValue('');
      await page.getByRole('link', { name: /第 1 次/ }).click();
      await expect(edit).toHaveCount(0);
      await expect(source).toHaveCount(0);
      expect(sent).toHaveLength(2);
    } finally {
      await page.close();
      await app.close();
    }
  });
}
