import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

test('A01 整理项目会话时保留路径、整棵子树和独立草稿', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-tree-'));
  const app = await startTestService(dir);
  try {
    await page.setViewportSize({ width: 1440, height: 850 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(app.origin + '/?conversation=new');
    await page.getByLabel('所属项目').fill('甲');
    const button = (name) => page.getByRole('button', { name, exact: true });
    const nav = page.getByRole('navigation', { name: '项目对话' });
    const draft = page.getByLabel('对话要求');
    await button('开始对话').click();
    for (const name of ['评审', '账本', '订单']) {
      await expect(draft).toHaveValue('');
      await expect(page.getByRole('article')).toHaveCount(0);
      await draft.fill(name);
      await button('提交演示').click();
      await expect(draft).toHaveValue('');
      if (name !== '订单') await button('新建子会话').press('Enter');
    }
    await draft.fill('保留这句');
    await expect(page.getByText('草稿已保存')).toBeVisible();
    await button('新建子会话').click();
    await expect(nav.getByRole('alert')).toContainText('上限');
    await expect(draft).toHaveValue('保留这句');
    await button('新建同级会话').click();
    await expect(draft).toHaveValue('');
    await button('折叠 账本').click();
    await expect(button('甲 · 订单')).toBeHidden();
    await nav.getByRole('searchbox').fill('订单');
    await expect(button('甲 · 评审')).toBeVisible();
    await expect(nav.getByText('2 个子会话')).toBeVisible();
    await button('甲 · 订单').click();
    await expect(draft).toHaveValue('保留这句');
    await nav.getByLabel('子会话层级上限').selectOption('3');
    await expect(nav.getByLabel('子会话层级上限')).toHaveValue('3');
    await button('新建子会话').click();
    await expect(draft).toHaveValue('');
    await button('新建子会话').click();
    await expect(nav.getByRole('alert')).toContainText('上限');
    await nav.getByLabel('子会话层级上限').selectOption('2');
    await expect(nav.getByLabel('子会话层级上限')).toHaveValue('2');
    await page.reload();
    await page.setViewportSize({ width: 730, height: 850 });
    await button('甲 · 账本').click();
    await nav.getByLabel('移动到').selectOption({ label: '评审 / 账本 / 订单' });
    await button('移动会话').click();
    await expect(nav.getByRole('alert')).toContainText('循环');
    await nav.getByLabel('移动到').selectOption({ label: '主会话' });
    await button('移动会话').click();
    await expect(nav.getByRole('alert')).toHaveCount(0);
    await expect(nav.getByLabel('移动到')).toHaveValue('');
    await page.reload();
    await nav.getByRole('searchbox').fill('订单');
    await expect(button('甲 · 评审')).toHaveCount(0);
    await button('甲 · 订单').click();
    await expect(draft).toHaveValue('保留这句');
    await expect(nav.getByText('1 个子会话')).toBeVisible();
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
