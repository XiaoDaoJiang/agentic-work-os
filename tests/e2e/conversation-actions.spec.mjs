import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('从工作图拖放起草与预览，键盘确认分支后标记起点', async ({ page }) => {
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
    await page.getByText('工作图', { exact: true }).press('Enter');
    const graph = page.getByRole('region', { name: '工作图' });
    const first = graph.getByRole('button', { name: /第 1 轮$/ });
    await page.setViewportSize({ width: 1440, height: 1400 });
    await first.dragTo(draft);
    await expect(page.getByLabel('草稿引用')).toContainText('首版', { timeout: 2000 });
    await expect(draft).toHaveValue('待考虑');
    await first.dragTo(graph.getByLabel('轮次画布'), { targetPosition: { x: 10, y: 110 } });
    const preview = page.getByRole('dialog');
    await expect(preview).toContainText('截至第 1 轮');
    await expect(preview).not.toContainText('第三版');
    await page.keyboard.press('Escape');
    await first.press('Enter');
    await graph.getByText('预览分支', { exact: true }).press('Enter');
    await preview.getByText('创建分支').click();
    await expect(draft).toHaveValue('');
    await page.getByText('工作图', { exact: true }).click();
    await expect(graph).toContainText('分支起点');
    await expect(graph).toContainText('首版 · 第 1 轮');
    await page.getByText('回到原对话第 1 轮').click();
    await expect(draft).toHaveValue('待考虑');
    await page.getByText('工作图', { exact: true }).click();
    await expect(graph.getByText(/分支起点/)).toContainText('首版 · 第 1 轮分支', { timeout: 1800 });
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('成果相遇比较，只对所选版本准备交接或委派', async ({ page }) => {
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
    await page.getByText('工作图', { exact: true }).press('Enter');
    const graph = page.getByRole('region', { name: '工作图' });
    const first = graph.getByRole('button', { name: /第 1 轮$/ });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const writes = [];
    page.on('request', (r) => {
      if (r.method() === 'POST') writes.push(r.url());
    });
    const third = graph.getByRole('button', { name: /第 3 轮$/ });
    await first.dragTo(third);
    const pair = graph.getByRole('region', { name: '图上比较' });
    await expect(pair).toContainText('第三版', { timeout: 1600 });
    await expect(pair).not.toContainText('第二版');
    await first.press('Enter');
    await graph.getByLabel('对比版本').selectOption({ index: 1 });
    await expect(pair).toContainText('第二版');
    await graph.getByLabel('参与者').fill('小张', { timeout: 1200 });
    await first.dragTo(graph.getByText('交给 小张'));
    const panel = graph.getByRole('group', { name: '准备交接' });
    await expect(panel).toContainText('小张');
    await panel.getByLabel('下一步').fill('核对');
    const scope = panel.getByLabel('对方可见');
    await expect(scope).not.toContainText('已记下要求');
    await panel.getByLabel('附上正文').check();
    await expect(scope).toContainText('已记下要求');
    await expect(scope).not.toContainText(/第二版|第三版|待考虑/);
    await graph.getByText('准备委派', { exact: true }).press('Enter');
    await expect(graph.getByLabel('结果交给')).toBeVisible();
    expect(writes).toEqual([]);
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
