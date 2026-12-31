import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('从首稿改为本次 10 人，保留默认人数与手选版本', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-revise-'));
  const app = await startTestService(dir);
  try {
    await page.goto(app.origin + '/?conversation=new');
    await page.getByRole('button', { name: '开始对话' }).click();
    const draft = page.getByLabel('对话要求');
    const submit = page.getByRole('button', { name: '提交演示' });
    for (const text of ['首版 20 人', '中断', '第三版']) {
      await draft.fill(text);
      if (text === '中断') await page.getByLabel('演示成果').selectOption('interrupted');
      await submit.click();
      await expect(draft).toHaveValue('');
    }
    await draft.fill('按 10 人修订');
    await page.getByText('引用整条回复', { exact: true }).first().click();
    const start = page.getByRole('button', { name: '以这版为起点' });
    await expect(start).toBeVisible();
    await start.press('Enter');
    await expect(submit).toBeDisabled();
    await expect(page.getByText(/人数冲突/)).toBeVisible();
    await draft.fill('暂不采用的改动');
    await page.getByText('取消改稿').click();
    await expect(draft).toHaveValue('按 10 人修订');
    await start.click();
    await page.getByLabel('本次人数').fill('10');
    await page.getByLabel('仅本次').check();
    await submit.click();
    await expect(draft).toHaveValue('');
    const left = page.getByLabel('左侧版本');
    await expect(left.locator('option:checked')).toHaveText('第 1 次');
    await expect(left.locator('option')).toHaveCount(3);
    await expect(page.getByLabel('右侧版本').locator('option:checked')).toHaveText('第 4 次');
    await expect(page.getByLabel('比较成果')).toContainText('20 人 → 10 人');
    await expect(page.getByText('默认人数 20 人')).toBeVisible();
    await left.selectOption({ label: '第 3 次' });
    await page.reload();
    await expect(left.locator('option:checked')).toHaveText('第 3 次');
    await draft.fill('下一次沿用默认');
    await submit.click();
    await expect(draft).toHaveValue('');
    const [chat] = await (await page.request.get(app.origin + '/api/conversations')).json();
    expect(chat.turns[4].people).toBe(20);
    expect(chat.turns[3].baseId).toBe(chat.turns[0].id);
    await expect(page.getByLabel('比较成果')).toContainText('演示未验收、未交付');
    await draft.fill('改为 12 人');
    await page.getByText('引用整条回复', { exact: true }).first().click();
    await start.click();
    await page.getByLabel('本次人数').fill('12');
    await page.getByLabel('更新默认人数').check();
    await submit.click();
    await expect(draft).toHaveValue('');
    await page.reload();
    await expect(page.getByText('默认人数 12 人')).toBeVisible();
    await draft.fill('继续使用新默认');
    await submit.click();
    await expect(draft).toHaveValue('');
    const [updated] = await (await page.request.get(app.origin + '/api/conversations')).json();
    expect(updated.turns[6].people).toBe(12);
    await page.route('**/api/conversations', (route) =>
      route.fulfill({
        json: [
          {
            ...chat,
            turns: chat.turns.map((turn, i) => (i === 2 || i === 3 ? { ...turn, reply: '' } : turn)),
          },
        ],
      }),
    );
    await page.reload();
    await expect(left.locator('option:checked')).toHaveText('原稿不可读');
    await expect(page.getByLabel('右侧版本').locator('option:checked')).toHaveText('原稿不可读');
    await expect(page.getByLabel('比较成果')).not.toContainText('第三版');
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
