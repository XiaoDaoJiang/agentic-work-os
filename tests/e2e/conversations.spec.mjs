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
      await page.getByRole('button', { name: project + ' · 发布评审', exact: true }).click();
      await expect(draft).toHaveValue(project + '草稿');
      await expect(
        page.getByLabel('对话记录').getByText(project + '的上线条件', { exact: true }),
      ).toBeVisible();
      await expect(page.getByLabel('对话记录').getByText(/的上线条件$/)).toHaveCount(1);
      await expect(page.getByLabel('对话记录').getByText(/未执行/).first()).toBeVisible();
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

test('跨项目并排在窄窗、聚焦、拆合和重开时保留输入和阅读现场', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-pair-'));
  const app = await startTestService(dir);
  try {
    await page.setViewportSize({ width: 730, height: 850 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const project of ['账本', '客户端']) {
      await page.goto(app.origin + '/?conversation=new');
      await page.getByLabel('所属项目').fill(project);
      await page.getByRole('button', { name: '开始对话' }).click();
      const draft = page.getByLabel('对话要求');
      await draft.fill('评审\n' + '核对明细\n'.repeat(70));
      await page.getByRole('button', { name: '提交演示' }).click();
      await expect(draft).toHaveValue('');
      await draft.fill(project + '草稿');
      await expect(page.getByText('草稿已保存')).toBeVisible();
    }
    const left = page.getByRole('region', { name: '客户端 · 评审' });
    const right = page.getByRole('region', { name: '账本 · 评审' });
    await page.getByRole('button', { name: /在旁边打开.*账本/ }).press('Enter');
    await expect(right.getByLabel('对话要求')).toHaveValue('账本草稿');
    await expect(left.getByLabel('对话要求')).toHaveValue('客户端草稿');
    const a = await left.boundingBox(),
      b = await right.boundingBox();
    expect(a.x + a.width).toBeLessThanOrEqual(b.x);
    expect(b.x + b.width).toBeLessThanOrEqual(730);
    const split = page.getByRole('slider', { name: '左栏宽度' });
    await expect(split).toBeVisible();
    await split.press('ArrowRight');
    await expect(split).toHaveValue('55');
    const draft = right.getByLabel('对话要求');
    await draft.press('Home');
    await draft.press('ArrowRight');
    const history = right.getByLabel('对话记录');
    await history.evaluate((el) => (el.scrollTop = 180));
    await left.getByText('聚焦').click();
    await expect(right).toBeHidden();
    await left.getByText('恢复并排').click();
    await right.getByText('拆为独立标签').click();
    await page.getByRole('button', { name: '切换到 客户端 · 评审' }).click();
    await expect(right).toBeHidden();
    // Playwright 1.52 的 dragTo 不支持 steps，滚动目标时可能跳过 dragstart。
    await page.getByRole('button', { name: '账本 · 评审', exact: true }).hover();
    const target = await left.boundingBox();
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + 40, { steps: 10 });
    await page.mouse.up();
    for (const width of [730, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      if (width === 1440) await page.reload();
      await expect(split).toHaveValue('55');
      await expect(draft).toHaveValue('账本草稿');
      await expect(left.getByLabel('对话要求')).toHaveValue('客户端草稿');
      expect(await draft.evaluate((el) => el.selectionStart)).toBe(1);
      expect(await history.evaluate((el) => el.scrollTop)).toBe(180);
    }
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    await page.route('**/api/conversations', async (route) => {
      await gate;
      await route.continue();
    });
    try {
      await draft.fill('保存还未完成');
      await left.getByText('聚焦').click();
      await left.getByText('恢复并排').click();
      await expect(draft).toHaveValue('保存还未完成', { timeout: 1000 });
    } finally {
      release();
    }
    await expect(right.getByText('草稿已保存')).toBeVisible();
    await page.getByText('关闭视图').click();
    await page.getByRole('button', { name: /切换到 客户端.*账本/ }).click();
    await expect(draft).toHaveValue('保存还未完成');
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
