import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('手动打开网页并固定，重复到达不打断另一栏输入', async ({ page, context }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-preview-'));
  const app = await startTestService(dir);
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(app.origin + '/?conversation=new');
    await page.getByText('开始对话').click();
    const menu = page.getByRole('button', { name: /^预览 ·/ });
    await expect(menu).toHaveCount(0);
    const draft = page.getByLabel('对话要求');
    await draft.fill('报价');
    await page.getByLabel('演示成果').selectOption('html', { timeout: 2000 });
    await page.getByText('提交演示').click();
    await expect(menu).toContainText('1 新增');
    await expect(page.locator('iframe')).toHaveCount(0);
    await menu.press('Enter');
    await page.getByText('报价单 · HTML · 第 1 轮').click();
    await expect(page.frameLocator('iframe').getByText('演示报价')).toBeVisible();
    await page.getByText('固定当前预览').click();
    await page.reload();
    await expect(page.getByText('取消固定')).toBeVisible();
    await page.getByText('回到第 1 轮').click();
    await expect(page.locator('article mark')).toBeFocused();
    const sender = await context.newPage();
    await sender.goto(page.url());
    await page.getByRole('link', { name: '新对话', exact: true }).click();
    await page.getByText('开始对话').click();
    await page.getByRole('button', { name: /在旁边打开.*报价/ }).click();
    const input = draft.first();
    await input.fill('正在核对');
    await input.press('ArrowLeft');
    for (const n of [1, 2]) {
      await sender.getByLabel('对话要求').fill('附件' + n);
      await sender.getByLabel('演示成果').selectOption('media', { timeout: 2000 });
      await sender.getByText('提交演示').click();
      await expect(sender.getByLabel('对话要求')).toHaveValue('');
      await expect(menu).toContainText('2 新增');
    }
    await expect(input).toBeFocused();
    await expect(input).toHaveJSProperty('selectionStart', 3);
    await expect(page.frameLocator('iframe').getByText('演示报价')).toBeVisible();
    await expect(page.locator('video')).toHaveCount(0);
    await menu.press('Enter');
    await page.getByText('成片 · 视频 · 第 2 轮').press('Escape');
    await expect(menu).toBeFocused();
    await expect(menu).toContainText('2 新增');
    await menu.press('Enter');
    await page.getByText('成片 · 视频 · 第 2 轮').click();
    await expect(page.locator('video')).toHaveJSProperty('paused', true);
    await expect(menu).toContainText('1 新增');
    await page.getByText('关闭预览').click();
    await page.getByText('关闭预览').click();
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(menu).toBeVisible();
    await menu.click();
    await page.getByText('封面 · 图片 · 第 2 轮').click();
    await expect(page.getByAltText('封面')).toHaveJSProperty('naturalWidth', 160);
    await sender.getByLabel('对话要求').fill('声音');
    await sender.getByLabel('演示成果').selectOption('audio', { timeout: 2000 });
    await sender.getByText('提交演示').click();
    await expect(menu).toContainText('1 新增');
    await menu.click();
    await page.getByText('静音样本 · 音频 · 第 4 轮').click();
    await expect(page.locator('audio')).toHaveJSProperty('paused', true);
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('运行网页仅在选择后读取，能分辨断线、失权和文件失效', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-page-'));
  const app = await startTestService(dir);
  try {
    await page.goto(app.origin + '/?conversation=new');
    await page.getByText('开始对话').click();
    await page.getByLabel('对话要求').fill('查看服务');
    await page.getByLabel('演示成果').selectOption('web', { timeout: 2000 });
    await page.getByText('提交演示').click();
    const menu = page.getByRole('button', { name: /^预览 ·/ });
    await expect(menu).toContainText('1 新增');
    const open = async () => {
      await menu.click();
      await page.getByText('状态页 · 网页 · 第 1 轮').click();
    };
    await open();
    await expect(page.frameLocator('iframe').getByText('演示服务在线')).toBeVisible();
    for (const [status, reason] of [
      [503, '服务不可达'],
      [404, '文件不可用'],
      [403, '权限受限'],
    ]) {
      await page.getByText('关闭预览').click();
      await page.route('**/api/conversations/demo-page', (route) => route.fulfill({ status }), { times: 1 });
      await open();
      await expect(page.getByText(reason, { exact: true })).toBeVisible();
      await expect(page.locator('iframe')).toHaveCount(0);
    }
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
