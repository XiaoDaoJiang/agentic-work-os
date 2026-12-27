import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '../../apps/server/dist/app.js';

test('one composer, one history and one search for goals with and without a project', async ({
  page,
}, info) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-unified-'));
  const app = await createApplication({
    databasePath: join(dir, 'demo.sqlite'),
    port: 0,
    intervalMs: 20,
    staticDir: resolve('apps/web/dist'),
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = page.getByLabel('你想完成什么？', { exact: true });
  const home = page.getByRole('link', { name: '新工作', exact: true });
  try {
    await page.goto(app.origin);
    await expect(page.getByText('代码工作台', { exact: true })).toHaveCount(0);
    await input.fill('准备活动通知');
    await button('开始演示').click();
    await expect(button('确认演示')).toBeEnabled();
    const original = page.url();
    await home.click();
    await input.fill('修正报名表的日期格式');
    await button('添加工作目录').press('Enter');
    await expect(input).toHaveValue('修正报名表的日期格式');
    const folder = page.getByLabel('工作目录 1', { exact: true });
    await folder.fill('C:/fixture/calendar');
    await page.getByRole('checkbox', { name: '修改目录中的文件' }).check();
    await page.reload();
    await expect(folder).toHaveValue('C:/fixture/calendar');
    await expect(input).toHaveValue('修正报名表的日期格式');
    expect(await page.locator('body').innerText()).not.toMatch(/代码工作台|Git|仓库|工作树路径|分支|commit/i);
    await page.screenshot({ path: info.outputPath('compose.png') });
    await input.press('Control+Enter');
    await expect(page.getByTestId('run-state')).toHaveText('模拟成功');
    const project = page.url();
    const records = page.getByRole('navigation', { name: '工作记录' });
    await expect(records).toContainText('准备活动通知');
    await expect(records).toContainText('修正报名表的日期格式');
    await expect(records.getByRole('link', { name: /修正报名表/ })).toHaveAttribute(
      'href',
      new URL(project).pathname + new URL(project).hash,
    );
    expect(await page.locator('body').innerText()).not.toMatch(
      /代码工作台|\bGit\b|仓库|base_revision|result_tree_hash/i,
    );
    await page.screenshot({ path: info.outputPath('project.png'), fullPage: true });
    await records.getByRole('link', { name: /准备活动通知/ }).click();
    await expect(page).toHaveURL(original);
    await expect(button('确认演示')).toBeEnabled();
    await page.keyboard.press('Control+k');
    const search = page.getByRole('dialog', { name: '查找工作' });
    await search.getByRole('searchbox').fill('calendar 日期');
    await expect(search.getByRole('row')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(project);
    await expect(page.getByTestId('run-state')).toHaveText('模拟成功');
    await page.goBack();
    await expect(page).toHaveURL(original);
    await expect(button('确认演示')).toBeEnabled();
    await page.goForward();
    await expect(page).toHaveURL(project);
    await page.reload();
    await expect(page.getByTestId('run-state')).toHaveText('模拟成功');
    const skip = page.getByRole('link', { name: '跳到主要内容' });
    await skip.focus();
    await skip.press('Enter');
    await expect(page).toHaveURL(project);
    await expect(page.getByRole('main')).toBeFocused();
    await expect(page.getByTestId('run-state')).toHaveText('模拟成功');
    expect(await (await page.request.get(app.origin + '/api/tasks')).json()).toHaveLength(1);
    expect(await (await page.request.get(app.origin + '/api/runs')).json()).toMatchObject([
      { execution_mode: 'mock' },
    ]);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('optional directories stay with one work across drafts, search, restart and grouping', async ({
  page,
}, info) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-dirs-'));
  const app = await createApplication({
    databasePath: join(dir, 'demo.sqlite'),
    port: 0,
    intervalMs: 12,
    staticDir: resolve('apps/web/dist'),
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(app.origin);
    const goal = page.getByLabel('你想完成什么？');
    await goal.fill('一起整理界面与服务的说明');
    await button('添加工作目录').click();
    const one = page.getByLabel('工作目录 1', { exact: true });
    const two = page.getByLabel('工作目录 2', { exact: true });
    await one.fill('C:/fixture/front');
    await button('再加一个目录').press('Enter');
    await two.fill('C:/fixture/back');
    await page.reload();
    await expect(one).toHaveValue('C:/fixture/front');
    await expect(two).toHaveValue('C:/fixture/back');
    await expect(goal).toHaveValue('一起整理界面与服务的说明');
    await expect(page.getByRole('checkbox', { name: '修改目录中的文件' })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('folders.png') });
    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await button('移除工作目录 2').click();
    await expect(two).toHaveCount(0);
    await button('再加一个目录').click();
    await two.fill('C:/fixture/back');
    await goal.press('Control+Enter');
    await expect(button('确认演示')).toBeEnabled();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await button('归属与关联').click();
    await expect(page.getByLabel('关联目录')).toHaveValue('C:/fixture/front\nC:/fixture/back');
    await page.keyboard.press('Escape');
    await page.getByLabel('查看方式').selectOption('按目录');
    const records = page.getByRole('navigation', { name: '工作记录' });
    const rows = records.getByRole('link').filter({ hasText: '一起整理界面与服务的说明' });
    await expect(records).toContainText('C:/fixture/front');
    await expect(records).toContainText('C:/fixture/back');
    await expect(rows).toHaveCount(2);
    const folder = records.getByRole('button', { name: 'C:/fixture/front', exact: true });
    await folder.press('Enter');
    await expect(folder).toHaveAttribute('aria-expanded', 'false');
    await expect(rows).toHaveCount(1);
    await folder.press('Enter');
    await expect(rows).toHaveCount(2);
    expect(await rows.nth(0).getAttribute('href')).toEqual(await rows.nth(1).getAttribute('href'));
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill('back');
    await expect(page.getByRole('row')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: '新工作', exact: true }).click();
    await expect(one).toHaveCount(0);
    await records.getByRole('button', { name: '使用目录 C:/fixture/front 新建工作' }).click();
    await expect(one).toHaveValue('C:/fixture/front');
    await expect(goal).toBeFocused();
    await page.screenshot({ path: info.outputPath('from-folder.png') });
    await button('移除工作目录 1').click();
    await expect(button('添加工作目录')).toBeVisible();
    expect(await (await page.request.get(app.origin + '/api/tasks')).json()).toEqual([]);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('using a previous result or practice cannot discard project instructions or allow hidden options', async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-project-draft-'));
  const app = await createApplication({
    databasePath: join(dir, 'demo.sqlite'),
    port: 0,
    intervalMs: 12,
    staticDir: resolve('apps/web/dist'),
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const home = page.getByRole('link', { name: '新工作', exact: true });
  try {
    await page.goto(app.origin);
    const goal = page.getByLabel('你想完成什么？');
    await goal.fill('撰写邮件');
    await button('开始演示').click();
    await button('确认演示').click();
    await button('归属与关联').click();
    await page.getByLabel('所属项目').fill('邮件');
    await button('保存归属').click();
    await expect(page.getByText('已保存工作归属')).toBeVisible();
    await page.keyboard.press('Escape');
    await button('下次也这样做').click();
    await page.getByLabel('保存一句做法', { exact: true }).fill('先列出要点');
    await button('保存做法').click();
    await expect(button('用这条做法新建')).toBeVisible();
    await home.click();
    await goal.fill('修复下拉菜单');
    await button('添加工作目录').click();
    await page.getByLabel('工作目录 1', { exact: true }).fill('C:/fixture/form');
    await page.getByRole('checkbox', { name: '修改目录中的文件' }).check();
    await page.getByText('完成标准与检查', { exact: false }).click();
    await page.getByLabel('检查命令（仅保存）').fill('DO_NOT_RUN');
    await page.getByRole('link', { name: /撰写邮件/ }).click();
    await button('下次也这样做').click();
    await button('用这条做法新建').click();
    await expect(page.getByRole('alert')).toContainText('再选用做法');
    await button('引用到新工作').click();
    await expect(page.getByRole('alert')).toContainText('再引用成果');
    await home.click();
    await expect(goal).toHaveValue('修复下拉菜单');
    await page.getByText('完成标准与检查', { exact: false }).click();
    await expect(page.getByLabel('检查命令（仅保存）')).toHaveValue('DO_NOT_RUN');
    await expect(button('开始演示')).toBeEnabled();
    await expect(page.getByRole('checkbox', { name: '修改目录中的文件' })).toBeChecked();
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
