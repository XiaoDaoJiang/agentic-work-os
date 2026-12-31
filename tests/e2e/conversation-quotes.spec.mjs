import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('键盘选第二处重复文字，重开后仍能精确定位并移除', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-quote-'));
  const app = await startTestService(dir);
  try {
    await page.setViewportSize({ width: 754, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(app.origin + '/?conversation=new');
    await page.getByRole('button', { name: '开始对话' }).click();
    const draft = page.getByLabel('对话要求');
    await draft.fill('发布评审');
    await page.getByRole('button', { name: '提交演示' }).click();
    await expect(draft).toHaveValue('');
    await draft.fill('请复查');
    await draft.press('ArrowLeft');
    const reply = page.getByLabel('第 1 轮回复');
    await expect(reply).toBeVisible();
    await reply.press('Control+Home');
    const offset = '演示 · 已记下要求，未读取目录、'.length;
    for (let n = 0; n < offset; n++) await reply.press('ArrowRight');
    await reply.press('Shift+ArrowRight');
    await expect(reply).toHaveJSProperty('selectionStart', offset);
    await expect(reply).toHaveJSProperty('selectionEnd', offset + 1);
    await reply.press('Tab');
    await page.keyboard.press('Enter');
    const card = page.getByRole('group', { name: '草稿引用' });
    await expect(card).toContainText('选段');
    await expect(draft).toHaveJSProperty('selectionStart', 2);
    await expect(page.getByText('草稿已保存')).toBeVisible();
    await page.reload();
    await card.locator('summary').click();
    await expect(card.getByText('未', { exact: true })).toBeVisible();
    await card.getByText('定位原文').click();
    await expect(reply).toHaveJSProperty('selectionStart', offset);
    await expect(reply).toHaveJSProperty('selectionEnd', offset + 1);
    await card.getByText('移除').click();
    await expect(card).toHaveCount(0);
    await expect(draft).toHaveValue('请复查');
    await page.setViewportSize({ width: 1440, height: 900 });
    await reply.press('Escape');
    await reply.press('Control+a');
    await reply.press('Control+c');
    await reply.press('Escape');
    await draft.press('Control+v');
    await expect(draft).toHaveValue(/未执行/);
    await expect(card).toHaveCount(0);
    await reply.scrollIntoViewIfNeeded();
    const { x, y } = await reply.boundingBox();
    await page.mouse.move(x + 15, y + 20);
    await page.mouse.down();
    await page.mouse.move(x + 75, y + 20, { steps: 5 });
    await page.mouse.up();
    await page.getByText('引用选段', { exact: true }).click({ timeout: 3000 });
    await expect(card).toContainText('选段');
    await card.getByText('移除').click();
    await expect(card).toHaveCount(0);
    await reply.press('Escape');
    await page.getByText('引用整条回复', { exact: true }).click({ timeout: 3000 });
    await expect(card).toContainText('整条回复');
    await card.locator('summary').click();
    await expect(card.locator('p')).toHaveText('演示 · 已记下要求，未读取目录、未执行、未发送。');
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('受理引用后丢回包，查原提交并重启，无重复提交', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-submit-'));
  let app = await startTestService(dir);
  try {
    await page.goto(app.origin + '/?conversation=new');
    await page.getByRole('button', { name: '开始对话' }).click();
    const draft = page.getByLabel('对话要求');
    const submit = page.getByText('提交演示', { exact: true });
    await draft.fill('报价');
    await submit.click();
    await page.getByRole('button', { name: '引用整条回复' }).click({ timeout: 5000 });
    await expect(page.getByRole('group', { name: '草稿引用' })).toBeVisible();
    await draft.fill('复查');
    await expect(page.getByText('草稿已保存')).toBeVisible();
    await expect(submit).toBeEnabled({ timeout: 2000 });
    let request;
    await page.route('**/api/conversations', async (route) => {
      if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'submit') {
        request = route.request().postDataJSON();
        expect((await route.fetch()).ok()).toBe(true);
        return route.abort();
      }
      return route.continue();
    });
    await submit.click();
    const saved = page.getByRole('group', { name: '已提交引用' });
    await expect(saved).toContainText('未提供');
    const search = new URL(page.url()).search;
    await app.stop();
    app = await startTestService(dir);
    await page.goto(app.origin + '/' + search);
    await expect(saved).toHaveCount(1);
    await saved.locator('summary').click();
    await expect(saved).toContainText('当时摘录');
    await saved.getByText('定位原文').click();
    await expect(page.getByLabel('第 1 轮回复')).toBeFocused();
    await page.getByRole('button', { name: '查看第 2 轮引用' }).click({ timeout: 2000 });
    await expect(saved.locator('summary')).toBeFocused();
    await page.unrouteAll();
    const response = await page.evaluate(async (data) => {
      const session = await (await fetch('/api/session')).json();
      return (
        await fetch('/api/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-WorkOS-Session': session.session_token },
          body: JSON.stringify(data),
        })
      ).json();
    }, request);
    expect(response.turns).toHaveLength(2);
    expect(response.turns[1].submissionId).toBe(request.submissionId);
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
