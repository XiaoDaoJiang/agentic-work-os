import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('关闭甲后，甲等待授权只在甲提示，乙继续输入', async ({ page, browser }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-parallel-'));
  const app = await startTestService(dir);
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(app.origin + '/?conversation=new');
    const button = (name) => page.getByRole('button', { name, exact: true });
    const draft = page.getByLabel('对话要求');
    async function start(text) {
      await page.getByLabel('演示目录').fill(dir);
      await button('开始对话').click();
      await draft.fill(text);
      await page.getByLabel('演示成果').selectOption('busy');
      await button('提交演示').click();
      await expect(button('模拟等待授权')).toBeVisible();
    }
    await start('核价');
    const controller = await browser.newPage();
    await controller.goto(page.url());
    await page.bringToFront();
    await button('关闭视图').press('Enter');
    await start('写说明');
    await expect(page.getByText(/共用目录，操作可能相互影响/)).toBeVisible();
    await draft.fill('继续写');
    await controller.getByRole('button', { name: '模拟等待授权' }).click();
    await expect(controller.getByRole('button', { name: '恢复队列' })).toBeVisible();
    await controller.close();
    const owner = button('未归入项目 · 核价 · 等待授权');
    await expect(owner).toBeVisible({ timeout: 4000 });
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue('继续写');
    await expect(button('模拟等待授权')).toBeVisible();
    await owner.press('Enter');
    await expect(button('恢复队列')).toBeVisible();
    await button('恢复队列').click();
    await expect(button('提交演示')).toBeVisible();
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
