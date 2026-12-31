import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('仅在归档列表确认删除，取消保留原会话，旁栏不受影响', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-delete-'));
  const app = await startTestService(dir);
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const project of ['乙', '甲']) {
      await page.goto(app.origin + '/?conversation=new');
      await page.getByLabel('所属项目').fill(project);
      await page.getByRole('button', { name: '开始对话' }).click();
      await expect(page.getByLabel('对话要求')).toBeVisible();
    }
    const other = await page.context().newPage();
    const [ , source ] = await (await page.request.get(app.origin + '/api/conversations')).json();
    await other.goto(app.origin + '/?conversation=' + source.id);
    await expect(other.getByLabel('对话要求')).toBeVisible();
    const nav = page.getByRole('navigation', { name: '项目对话' });
    const button = (name) => nav.getByRole('button', { name, exact: true });
    await button('在旁边打开 乙 · 新对话').click();
    await expect(page.getByLabel('对话要求')).toHaveCount(2);
    const remove = button('删除会话 乙 · 新对话');
    await expect(remove).toHaveCount(0);
    await button('归档 乙 · 新对话').click();
    await expect(button('乙 · 新对话')).toHaveCount(0);
    await button('已归档').click();
    await expect(remove).toBeVisible({ timeout: 2000 });
    let message;
    page.once('dialog', async (d) => {
      message = d.message();
      await d.dismiss();
    });
    await remove.press('Enter');
    expect(message).toMatch(/乙.*不可恢复.*引用.*其他会话.*Codex.*外部/s);
    await expect(page.getByLabel('对话要求')).toHaveCount(2);
    page.once('dialog', (d) => d.accept());
    await remove.click();
    await expect(remove).toHaveCount(0);
    await expect(page.getByLabel('对话要求')).toHaveCount(1);
    await expect(other.getByLabel('对话要求')).toHaveCount(0);
    await other.close();
    await page.reload();
    await button('已归档').click();
    await expect(button('乙 · 新对话')).toHaveCount(0);
    await expect(page.getByLabel('对话要求')).toHaveCount(1);
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
