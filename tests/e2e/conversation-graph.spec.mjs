import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('轮次图只连已提交引用，同轮两次引用可分别回查选段和去向', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-graph-'));
  const app = await startTestService(dir);
  try {
    await page.setViewportSize({ width: 730, height: 850 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(app.origin + '/?conversation=new');
    await page.getByRole('button', { name: '开始对话' }).click();
    const draft = page.getByLabel('对话要求');
    async function submit() {
      await draft.fill('复查');
      await page.getByRole('button', { name: '提交演示' }).click();
      await expect(draft).toHaveValue('');
    }
    await submit();
    await submit();
    const reply = page.getByLabel('第 1 轮回复');
    for (const start of [11, 17]) {
      await reply.press('Control+Home');
      for (let i = 0; i < start; i++) await reply.press('ArrowRight');
      await reply.press('Shift+ArrowRight');
      await page.getByRole('button', { name: '引用选段', exact: true }).click();
    }
    await expect(page.getByRole('group', { name: '草稿引用' })).toHaveCount(2);
    await page.getByText('轮次图', { exact: true }).click({ timeout: 2000 });
    const graph = page.getByRole('region', { name: '轮次图' });
    await expect(graph.getByText('暂无引用')).toBeVisible();
    await submit();
    await page.reload();
    await page.getByText('轮次图', { exact: true }).press('Enter');
    const links = graph.getByText(/第 1 轮 → 第 3 轮/);
    await expect(links).toHaveCount(2);
    await links.last().click();
    await graph.getByRole('button', { name: '来源 · 定位到第 1 轮' }).press('Enter');
    await expect(reply).toBeFocused();
    await expect(reply).toHaveJSProperty('selectionStart', 17);
    await expect(reply).toHaveJSProperty('selectionEnd', 18);
    await graph.getByRole('button', { name: '去向 · 定位到第 3 轮' }).click();
    const cards = page.getByRole('group', { name: '已提交引用' });
    await expect(cards.last().locator('summary')).toBeFocused();
    await expect(cards.last().locator('p')).toHaveText('未');
    await expect(cards.first().locator('p')).toBeHidden();
    await page.route('**/api/conversations', (route) => route.fulfill({ json: [] }));
    await graph.getByRole('button', { name: '来源 · 定位到第 1 轮' }).click();
    await expect(graph.getByRole('alert')).toContainText('无法核对');
    await expect(links).toHaveCount(0);
    await expect(reply).not.toBeFocused();
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('仅有中断的轮次能回看请求，没有回复、成果或引用线', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-graph-'));
  const app = await startTestService(dir);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(app.origin + '/?conversation=new');
    await page.getByRole('button', { name: '开始对话' }).click();
    await page.getByLabel('对话要求').fill('核对订单');
    await page.getByLabel('演示成果').selectOption({ label: '中断（无成果）' }, { timeout: 2000 });
    await page.getByRole('button', { name: '提交演示' }).click();
    await expect(page.getByLabel('对话要求')).toHaveValue('');
    await page.reload();
    await page.getByText('轮次图', { exact: true }).click();
    const graph = page.getByRole('region', { name: '轮次图' });
    await graph.getByText('第 1 轮 · 核对订单').click();
    await expect(graph.getByText('中断，未生成回复')).toBeVisible();
    await expect(graph.getByText('暂无引用')).toBeVisible();
    await expect(page.getByLabel('第 1 轮回复')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /预览/ })).toHaveCount(0);
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('并排不造线，提交后从另一栏来回定位，不改写草稿', async ({ page }) => {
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
    await a.getByText('轮次图', { exact: true }).click();
    const graph = a.getByRole('region', { name: '轮次图' });
    await expect(graph.getByText('暂无引用')).toBeVisible();
    await a.getByLabel('对话要求').fill('保留');
    await a.getByRole('button', { name: '引用到 发布 · 复查' }).click();
    await expect(b.getByLabel('草稿引用')).toBeVisible();
    await b.getByLabel('对话要求').fill('核对');
    await b.getByText('提交演示', { exact: true }).click();
    await expect(b.getByLabel('已提交引用')).toBeVisible();
    await graph.getByText(/第 1 轮 → 第 2 轮/).click({ timeout: 2000 });
    await graph.getByRole('button', { name: '去向 · 定位到第 2 轮' }).click();
    await expect(b.getByLabel('已提交引用').locator('summary')).toBeFocused();
    await graph.getByRole('button', { name: '来源 · 定位到第 1 轮' }).click();
    await expect(a.getByLabel('第 1 轮回复')).toBeFocused();
    await expect(a.getByLabel('对话要求')).toHaveValue('保留');
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
