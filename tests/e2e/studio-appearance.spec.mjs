import { expect, test as base } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '../../apps/server/dist/app.js';

const test = base.extend({
  origin: async ({ page }, runTest) => {
    const dir = mkdtempSync(join(tmpdir(), 'workos-appearance-'));
    const app = await createApplication({
      databasePath: join(dir, 'demo.sqlite'),
      port: 0,
      intervalMs: 15,
      staticDir: resolve('apps/web/dist'),
    });
    try {
      await runTest(app.origin);
    } finally {
      await page.close();
      await app.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  },
});

const appearance = (page) => page.getByRole('combobox', { name: '外观' });

async function expectPalette(page, theme) {
  await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const [width, height] of [
  [1440, 900],
  [320, 684],
]) {
  test(`the composer and project options follow the OS and remember explicit choices at ${width}px`, async ({
    page,
    origin,
  }, info) => {
    await page.setViewportSize({ width, height });
    const theme = appearance(page);
    const home = page.getByRole('textbox', { name: '你想完成什么？' });
    const code = page.getByLabel('工作目录 1', { exact: true });
    const capture = async (name) => page.screenshot({ path: info.outputPath(name + '.png') });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(origin);
    await expect(home).toBeInViewport();
    await expect(page.getByRole('button', { name: /海边换书会海报/ })).toBeVisible();
    await capture('home-light');
    await page.getByRole('button', { name: '添加工作目录', exact: true }).click();
    await expect(code).toBeInViewport();
    await expect(home).toBeVisible();
    await capture('code-light');
    await expect(theme).toHaveValue('system');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectPalette(page, 'dark');
    await capture('code-dark');
    await theme.selectOption({ label: '浅色' });
    await page.reload();
    await expect(theme).toHaveValue('light');
    await expectPalette(page, 'light');
    await page.getByRole('button', { name: '移除工作目录 1' }).click();
    await expect(theme).toHaveValue('light');
    await expectPalette(page, 'light');
    await theme.selectOption({ label: '跟随系统' });
    await expectPalette(page, 'dark');
    await capture('home-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expectPalette(page, 'light');
    await theme.selectOption({ label: '深色' });
    await page.reload();
    await expect(theme).toHaveValue('dark');
    await expectPalette(page, 'dark');
    await page.getByRole('button', { name: '添加工作目录', exact: true }).click();
    await expect(theme).toHaveValue('dark');
    await expectPalette(page, 'dark');
    await theme.selectOption({ label: '跟随系统' });
    await expectPalette(page, 'light');
  });
}

for (const colorScheme of ['light', 'dark']) {
  test(`empty states, disabled start and keyboard focus at 320px in ${colorScheme} mode`, async ({
    page,
    origin,
  }, info) => {
    await page.setViewportSize({ width: 320, height: 684 });
    await page.emulateMedia({ colorScheme });
    const submissions = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/works')
        submissions.push(request.url());
    });
    await page.goto(origin);
    const start = page.getByRole('button', { name: '开始演示' });
    await expect(start).toBeDisabled();
    await page.getByRole('link', { name: '已归档' }).click();
    const newWork = page.getByRole('link', { name: '开始一项工作' });
    await expect(newWork).toBeInViewport();
    await page.screenshot({ path: info.outputPath('archive.png') });
    await newWork.click();
    await page.getByRole('button', { name: '工作记录' }).click();
    const dialog = page.getByRole('dialog', { name: '查找工作' });
    await expect(dialog).toContainText('还没有工作记录');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    const editor = page.getByRole('textbox', { name: '你想完成什么？' });
    await editor.fill('   ');
    await editor.press('Control+Enter');
    await expect(start).toBeDisabled();
    await start.click({ force: true });
    await expect(editor).toBeVisible();
    expect(submissions).toHaveLength(0);
    await editor.fill('活动方案' + 'A'.repeat(160));
    await editor.press('Tab');
    const attach = page.getByRole('button', { name: '添加材料', exact: true });
    await expect(attach).toBeFocused();
    await expect(attach).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: '添加工作目录' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: '演示', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(start).toBeFocused();
    await expect(start).toHaveCSS('outline-style', 'solid');
    await expectPalette(page, colorScheme);
    await page.screenshot({ path: info.outputPath('focus.png') });
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: '确认演示' })).toBeVisible();
    expect(submissions).toHaveLength(1);
    await expectPalette(page, colorScheme);
    await page.getByRole('link', {name:'新工作',exact:true}).click();
    await page.getByRole('button', { name: '添加工作目录', exact: true }).click();
    await expect(page.getByLabel('工作目录 1', {exact:true})).toBeInViewport();
    await expect(editor).toBeInViewport();
    await expectPalette(page, colorScheme);
    await page.screenshot({ path: info.outputPath('project-options.png') });
  });
}
