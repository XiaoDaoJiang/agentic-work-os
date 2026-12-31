import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('演示忙时逐条排队，重开后只继续未撤回的要求', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-quote-'));
  const app = await startTestService(dir);
  try {
    await page.setViewportSize({ width: 754, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(app.origin + '/?conversation=new');
    await page.getByRole('button', { name: '开始对话' }).click();
    const draft = page.getByLabel('对话要求');
    const button = (name) => page.getByRole('button', { name, exact: true });
    await draft.fill('发布评审');
    await page.getByLabel('演示成果').selectOption('busy', { timeout: 3000 });
    await button('提交演示').click();
    for (const text of ['甲', '乙']) {
      await expect(draft).toHaveValue('');
      await draft.fill(text);
      await button('加入队列').click();
    }
    await expect(draft).toHaveValue('');
    await button('编辑').first().press('Enter');
    await page.getByLabel('编辑待发要求').fill('甲改');
    await button('保存修改').click();
    await expect(page.getByText('甲改', { exact: true })).toBeVisible();
    await button('撤回').last().click();
    await expect(page.getByText('已撤回 · 未提供')).toBeVisible();
    await draft.fill('先复核预算');
    await button('加入队列').click();
    await expect(button('转为引导')).toHaveCount(2);
    await button('转为引导').last().press('Enter');
    const receipt = page.getByText('第 1 轮已收到引导，未确认执行');
    await expect(receipt).toBeVisible();
    await expect(button('停止演示')).toBeEnabled();
    await page.reload();
    await expect(receipt).toBeVisible();
    await button('模拟等待授权').click();
    await expect(page.getByText('等待授权 · 队列暂停')).toBeVisible();
    await button('恢复队列').click();
    await expect(page.getByLabel('对话记录')).toContainText('甲改');
    await expect(page.getByLabel('对话记录')).not.toContainText('乙');
    await draft.fill('测试断线');
    await button('加入队列').click();
    await button('编辑').first().click();
    const editor = page.getByLabel('编辑待发要求');
    await editor.fill('断线保留');
    await page.route('**/api/conversations', route=>route.abort());
    await button('保存修改').click();
    await expect(page.getByText(/请复制保留输入/)).toBeVisible();
    await expect(editor).toHaveValue('断线保留');
    await expect(editor).toBeEnabled();
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
