import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';
for (const [project, count, rounds, total] of [
  ['读书会', 30, 61, 90],
  ['软件维护', 29, 65, 100],
  ['游戏开发', 29, 66, 99],
  ['七天旅行', 29, 66, 99],
]) {
  test(project + ' 工作图逐条核对引用并保留专题外来源', async ({ page }) => {
    const dir = mkdtempSync(join(tmpdir(), 'awos-focus-'));
    const app = await startTestService(dir);
    try {
      const chats = Array.from({ length: count }, (_, i) => ({
        id: 'c' + i,
        parentId: i > 20 && i <= 28 ? 'c1' : i && i <= 20 ? 'c0' : undefined,
        title: '问题' + i,
        project: i === 29 ? '外部' : project,
        revision: 1,
        draft: '',
        turns: Array.from({ length: i ? 2 : rounds - 2 * (count - 1) }, (_, j) => ({
          id: i + '-' + j,
          text: '核对' + i + '-' + j,
          reply: i ? '材料' : '结论：暂缓',
          quotes: [],
        })),
      }));
      for (let i = 0; i < total; i++) {
        const target = chats[i % 29],
          source = chats[i === 1 ? (count === 30 ? 29 : 20) : (i + 1) % 29];
        target.turns[1].quotes.push({
          id: 'q' + i,
          targetId: target.id,
          targetTurnId: target.turns[1].id,
          sourceId: source.id,
          turnId: source.turns[0].id,
          sourceStatus: 'current',
          scope: 'selection',
          start: 0,
          end: 1,
          excerpt: source.turns[0].reply[0],
        });
      }
      await page.route('**/api/conversations', (r) => r.fulfill({ json: chats }));
      await page.goto(app.origin + '/?conversation=c0');
      await page.getByText('工作图', { exact: true }).press('Enter', { timeout: 3000 });
      const view = page.getByRole('region', { name: '工作图' });
      await view.getByText('引用列表 · ' + total).click();
      await expect(view.getByLabel('引用列表').locator(':scope > details')).toHaveCount(total);
      await expect(view.getByLabel('轮次画布').getByRole('button')).toHaveCount(rounds);
      await view.getByLabel('查看范围').selectOption('main');
      await expect(view.getByLabel('轮次画布').getByRole('button')).toHaveCount(rounds - 2 * (count - 1));
      await view.getByLabel('轮次画布').getByRole('button').first().press('Enter');
      await expect(view.getByText('结论：暂缓', { exact: true })).toBeVisible();
      await view.getByLabel('查看范围').selectOption('c1');
      await expect(view.getByRole('button', { name: /外部材料.*问题(29|20)/ }).first()).toBeVisible();
      await view.getByLabel('查找轮次').fill('核对1-1');
      await view
        .getByRole('button', { name: /问题1 · 第 2 轮/ })
        .first()
        .click();
      await expect(view.getByText('暂无明确结论')).toBeVisible();
      if (count === 30) {
        await view.getByLabel('节点批注').fill('仅自己看');
        await view.getByLabel('查找轮次').fill('');
        await view.getByLabel('查看范围').selectOption('');
        await view.getByText('右移节点').click();
        await view.getByText('放大', { exact: true }).press('Enter');
        await view.getByText('定位选中').click();
        const canvas = view.getByLabel('轮次画布');
        const y = await canvas.evaluate((el) => el.scrollTop);
        expect(y).toBeGreaterThan(0);
        await page.reload();
        await page.getByText('工作图', { exact: true }).press('Enter');
        await expect(view.getByLabel('节点批注')).toHaveValue('仅自己看');
        await expect(canvas).toHaveJSProperty('scrollTop', y);
        await expect(view.getByText('125%')).toBeVisible();
        await view.getByText('引用列表 · 90').click();
        await view.getByLabel('引用列表').locator('summary').first().click();
        await view.getByLabel('引用批注').first().fill('仅供核对');
        await expect(view.getByLabel('引用列表').locator('li p').first()).toHaveText('材');
      }
    } finally {
      await app.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
