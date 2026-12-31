import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('同名对话在重启后保留各项目的要求和草稿，未授权不访问目录', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-chat-'));
  let app = await startTestService(dir);
  try {
    const writes = [];
    page.on('request', (req) => {
      if (req.method() === 'POST') writes.push(new URL(req.url()).pathname);
    });
    await page.goto(app.origin);
    const draft = page.getByRole('textbox', { name: '对话要求' });
    for (const project of ['账本', '客户端']) {
      await page.getByRole('link', { name: '新对话', exact: true }).click();
      await page.getByLabel('所属项目').fill(project);
      await page.getByRole('button', { name: '开始对话' }).click();
      for (const text of ['发布评审', project + '的上线条件']) {
        await draft.fill(text);
        await page.getByRole('button', { name: '提交演示' }).click();
        await expect(draft).toHaveValue('');
      }
      await draft.fill(project + '草稿');
      await expect(page.getByText('草稿已保存', { exact: true })).toBeVisible();
    }
    await app.stop();
    app = await startTestService(dir);
    await page.goto(app.origin + '/?conversation=new');
    for (const project of ['账本', '客户端']) {
      await page.getByRole('button', { name: project + ' · 发布评审' }).click();
      await expect(draft).toHaveValue(project + '草稿');
      await expect(page.getByText(project + '的上线条件', { exact: true })).toBeVisible();
      await expect(page.getByText(/的上线条件$/)).toHaveCount(1);
      await expect(page.getByText(/未执行/).first()).toBeVisible();
    }
    expect([...new Set(writes)]).toEqual(['/api/conversations']);
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('旧页无法覆盖其他页刚保存的草稿', async ({ page, context }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-chat-race-'));
  const app = await startTestService(dir);
  try {
    await page.goto(app.origin + '/?conversation=new');
    await page.getByRole('button', { name: '开始对话' }).click();
    const draft = page.getByLabel('对话要求');
    await expect(draft).toBeVisible();
    const second = await context.newPage();
    await second.goto(page.url());
    const stale = second.getByLabel('对话要求');
    await expect(stale).toBeVisible();
    await draft.fill('已核对');
    await expect(page.getByText('草稿已保存')).toBeVisible();
    await stale.fill('待复查');
    await expect(second.getByText(/对话已在别处更新/)).toBeVisible();
    await expect(stale).toHaveValue('待复查');
    await page.reload();
    await expect(draft).toHaveValue('已核对');
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
