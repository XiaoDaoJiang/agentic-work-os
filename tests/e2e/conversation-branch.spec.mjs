import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('键盘预览截止轮后另开分支，重开可回到原稿', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-branch-'));
  const app = await startTestService(dir);
  try {
    await page.goto(app.origin + '/?conversation=new');
    await page.getByRole('button', { name: '开始对话' }).click();
    const draft = page.getByRole('textbox', { name: '对话要求' });
    for (const text of ['首版', '第二版', '第三版']) {
      await draft.fill(text);
      await page.getByRole('button', { name: '提交演示' }).click();
      await expect(draft).toHaveValue('');
    }
    await draft.fill('待考虑');
    await expect(page.getByText('草稿已保存', { exact: true })).toBeVisible();
    const start = page.getByRole('button', { name: '从这轮分支' }).first();
    await expect(start).toBeVisible();
    await start.press('Enter');
    const preview = page.getByRole('dialog');
    await expect(preview).toContainText('截至第 1 轮');
    await expect(preview).toContainText('首版');
    await expect(preview).not.toContainText(/第二版|第三版/);
    await page.keyboard.press('Escape');
    await expect(start).toBeFocused();
    await start.press('Enter');
    // 同一事件循环内重开，上一轮的原生 close 事件会在新预览之后到达。
    await start.evaluate(async (button) => {
      const dialog = document.querySelector('dialog[open]');
      const closed = new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }));
      dialog.close();
      button.click();
      await closed;
    });
    await expect(preview).toContainText('截至第 1 轮');
    await preview.getByText('创建分支').click();
    await expect(draft).toHaveValue('');
    await page.reload();
    await expect(page.getByLabel('对话记录')).toContainText('首版');
    await expect(page.getByText('第二版', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '回到原对话第 1 轮' }).click();
    await expect(draft).toHaveValue('待考虑');
    await expect(page.getByLabel('对话记录').getByText('第三版', { exact: true })).toBeVisible();
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
