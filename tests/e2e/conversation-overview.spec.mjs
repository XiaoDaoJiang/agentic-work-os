import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('从暂缓发布追溯到账本，再查看下游', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-graph-'));
  const app = await startTestService(dir);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const name of ['复查', '账本']) {
      await page.goto(app.origin + '/?conversation=new');
      await page.getByLabel('所属项目').fill('发布');
      await page.getByText('开始对话', { exact: true }).click();
      await page.getByLabel('对话要求').fill(name);
      await page.getByText('提交演示', { exact: true }).click();
      await expect(page.getByLabel('对话要求')).toHaveValue('');
    }
    await page.getByRole('button', { name: '在旁边打开 发布 · 复查' }).click();
    const a = page.getByRole('region', { name: '发布 · 账本' });
    const b = page.getByRole('region', { name: '发布 · 复查' });

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await a.getByRole('button', { name: '引用到 发布 · 复查' }).click();
    await expect(b.getByLabel('草稿引用')).toBeVisible();
    await b.getByLabel('对话要求').fill('暂缓发布');
    await b.getByText('提交演示', { exact: true }).click();
    await expect(b.getByLabel('已提交引用')).toBeVisible();
    await b.getByText('会话总览', { exact: true }).press('Enter', { timeout: 2000 });
    const view = b.getByRole('region', { name: '会话总览' });
    await view.getByText('发布 · 复查 · 来往引用 1 次').click();
    await view.getByText('发布 · 账本 → 发布 · 复查 · 1 次').click();
    await view.getByText(/暂缓发布/).click();
    await view.getByText('追溯来源').press('Enter');
    await expect(view.getByText(/不代表因果/)).toBeVisible();
    await view.getByRole('button', { name: '来源 · 定位到第 1 轮' }).click();
    await expect(a.getByLabel('第 1 轮回复')).toBeFocused();
    await view.getByText('查看下游').click();
    await view.getByRole('button', { name: '去向 · 定位到第 2 轮' }).click();
    await expect(b.getByLabel('已提交引用').locator('summary')).toBeFocused();
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
