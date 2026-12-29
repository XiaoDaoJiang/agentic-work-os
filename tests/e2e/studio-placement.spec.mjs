import { test, expect } from '@playwright/test';
import { delimiter, join } from 'node:path';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';
import { chooseFolder } from './choose-folder.mjs';

test('browse allowed roots and confirm only the directory opened on screen', async ({ page }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'workos-browse-')));
  const first = join(dir, '第一组');
  const second = join(dir, '第二组');
  const name = '带 空格的项目' + '很长的文件夹'.repeat(6);
  const project = join(first, name);
  mkdirSync(project, { recursive: true });
  mkdirSync(second);
  writeFileSync(join(first, 'sample.txt'), 'fixture');
  const app = await startTestService(join(dir, 'data'), 0, undefined, [], [first, second].join(delimiter));
  try {
    await page.setViewportSize({ width: 320, height: 640 });
    const requests = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/api/work-directory')) requests.push(request.postDataJSON());
    });
    await page.goto(app.origin);
    const trigger = page.getByRole('button', { name: '添加工作目录' });
    await expect(trigger).toBeVisible();
    expect(requests).toEqual([]);
    await trigger.press('Enter');
    const dialog = page.getByRole('dialog', { name: '选择工作目录' });
    const address = dialog.getByRole('textbox', { name: '目录路径' });
    const up = dialog.getByRole('button', { name: '上一级' });
    const confirm = dialog.getByRole('button', { name: '选择当前目录' });
    await expect(address).toHaveValue(first);
    await expect(address).toBeFocused();
    await expect(up).toBeDisabled();
    await expect(dialog.getByText('sample.txt')).toHaveCount(0);
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await dialog.getByRole('button', { name }).press('Enter');
    await expect(dialog.getByText('没有可浏览的子目录')).toBeVisible();
    await expect(address).toHaveValue(project);
    await up.click();
    await expect(address).toHaveValue(first);
    await dialog.getByRole('combobox', { name: '切换根目录' }).selectOption(second);
    await expect(address).toHaveValue(second);
    await expect(confirm).toBeEnabled();
    await address.fill(project);
    await expect(confirm).toBeDisabled();
    expect(requests.at(-1)).toEqual({ path: second });
    await address.press('Enter');
    await expect(confirm).toBeEnabled();
    await expect(address).toHaveValue(project);
    await confirm.click();
    const change = page.getByRole('button', { name: '更换工作目录' });
    await expect(change).toHaveAttribute('title', project);
    await page.getByLabel('执行位置').selectOption('local');
    await change.click();
    await expect(address).toHaveValue(project);
    await up.click();
    await expect(address).toHaveValue(first);
    await address.fill(dir);
    await dialog.getByRole('button', { name: '前往' }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('button', { name: '返回起始目录' }).click();
    await expect(address).toHaveValue(first);
    await page.keyboard.press('Escape');
    await expect(change).toBeFocused();
    await expect(change).toHaveAttribute('title', project);
    await expect(page.getByLabel('执行位置')).toHaveValue('local');
    const pending = Promise.withResolvers();
    await page.route('**/api/work-directory', (route) => pending.resolve(route), { times: 1 });
    await change.click();
    const stalled = await pending.promise;
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('button', { name: '取消' }).click();
    await change.click();
    await expect(confirm).toBeEnabled();
    await stalled.fulfill({
      json: { roots: [second], path: second, parent: null, entries: [], limited: false },
    });
    await confirm.click();
    await expect(change).toHaveAttribute('title', project);
    await expect(page.getByLabel('执行位置')).toHaveValue('local');
  } finally {
    await page.close();
    await app.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

for (const placement of ['local', 'worktree']) {
  test('choose a folder and preserve ' + placement + ' through draft and execution', async ({ page }) => {
    const dir = mkdtempSync(join(tmpdir(), 'workos-placement-'));
    const app = await startTestService(dir);
    try {
      await page.goto(app.origin);
      await page.setViewportSize({ width: 320, height: 720 });
      await page.getByLabel('你想完成什么？').fill('调整工作台');
      await chooseFolder(page, null, true);
      await expect(page.getByLabel('执行位置')).toHaveCount(0);
      await chooseFolder(page, 'C:/fixture/' + '很长的文件夹'.repeat(8), true);
      const mode = page.getByLabel('执行位置', { exact: true });
      await mode.selectOption(placement);
      await expect(page.locator('.project-input')).toHaveCount(0);
      await expect(page.getByText(/完成标准与检查|本次执行验证/)).toHaveCount(0);
      await page.getByLabel('你想完成什么？').fill('调整工作台，完成后用窄屏检查，不确定时先问我。');
      await page.reload();
      await expect(mode).toHaveValue(placement);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
      await page.getByRole('button', { name: '开始演示' }).click();
      await expect(page.getByTestId('run-state')).toHaveText('模拟成功', { timeout: 10000 });
      const [run] = await (await page.request.get(app.origin + '/api/runs')).json();
      expect(run.input_snapshot.task.workspace_mode).toBe(placement);
      expect(run.input_snapshot.task.goal).toBe('调整工作台，完成后用窄屏检查，不确定时先问我。');
      expect(run.input_snapshot.task).not.toHaveProperty('definition_of_done');
      expect(run.input_snapshot.task).not.toHaveProperty('verification_draft');
      const nav = page.getByRole('navigation', { name: '证据导航' });
      if (placement === 'local') {
        await expect(nav.getByRole('button', { name: '交付' })).toHaveCount(0);
        await expect(nav.getByRole('button', { name: '验证' })).toHaveCount(0);
        await page.getByRole('button', { name: '继续修改', exact: true }).click();
        await expect(page.getByLabel('目标', { exact: true })).toBeFocused();
        await expect(page.getByLabel('执行位置')).toHaveValue('local');
      } else {
        await expect(nav.getByRole('button', { name: '交付' })).toBeVisible();
      }
      await expect(page.locator('.project-meta')).toContainText(placement === 'local' ? 'Local' : 'Worktree');
    } finally {
      await page.close();
      await app.stop();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

test('picker error, retry, mode switch and changing folders keep the previous version intact', async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-placement-edit-'));
  const app = await startTestService(dir);
  try {
    await page.goto(app.origin);
    await page.getByLabel('你想完成什么？').fill('继续工作');
    await page.route(
      '**/api/work-directory',
      (r) => r.fulfill({ status: 503, json: { message: '无法打开目录，请重试。' } }),
      { times: 1 },
    );
    await page.getByRole('button', { name: '添加工作目录' }).click();
    await expect(page.getByRole('alert').filter({ hasText: '无法打开目录' })).toBeVisible();
    const path = 'C:/fixture/first';
    await page.route(
      '**/api/work-directory',
      (route) => route.fulfill({ json: { roots: [path], path, parent: null, entries: [], limited: true } }),
      { times: 1 },
    );
    await page.getByRole('button', { name: '重试', exact: true }).click();
    await expect(page.getByText('仅显示部分目录，可粘贴完整路径前往。')).toBeVisible();
    await page.getByRole('button', { name: '选择当前目录' }).click();
    const mode = page.getByLabel('执行位置', { exact: true });
    await mode.selectOption('local');
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByTestId('run-state')).toHaveText('模拟成功', { timeout: 10000 });
    await page.getByRole('button', { name: '编辑输入' }).click();
    await chooseFolder(page, 'C:/fixture/second');
    const save = page.getByRole('button', { name: '保存修改' });
    await expect(save).toBeDisabled();
    await mode.selectOption('worktree');
    await save.click();
    await expect(page.locator('.project-meta')).toContainText('Worktree');
    await expect(page.locator('.project-meta')).toContainText('C:/fixture/second');
    const [run] = await (await page.request.get(app.origin + '/api/runs')).json();
    expect(run.input_snapshot.task).toMatchObject({
      workspace_mode: 'local',
      repository_path: 'C:/fixture/first',
    });
    expect(run.phase).toBe('agent');
  } finally {
    await page.close();
    await app.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

for (const first of ['directory', 'files'])
  test('combine attachments and workspace, starting with ' + first, async ({ page }) => {
    const dir = mkdtempSync(join(tmpdir(), 'workos-both-'));
    const app = await startTestService(dir);
    try {
      await page.setViewportSize({ width: 320, height: 760 });
      await page.goto(app.origin);
      await page.getByLabel('你想完成什么？').fill('按材料修改说明');
      const add = async () => {
        await page
          .locator('input[type=file]')
          .setInputFiles({ name: '说明.md', mimeType: 'text/markdown', buffer: Buffer.from('sample') });
        await expect(page.getByRole('button', { name: '移除 说明.md' })).toBeVisible();
      };
      if (first === 'files') await add();
      await chooseFolder(page, 'C:/fixture/project');
      const mode = page.getByLabel('执行位置');
      await mode.selectOption('local');
      if (first === 'directory') await add();
      await mode.selectOption('worktree');
      await chooseFolder(page, 'C:/fixture/other');
      await mode.selectOption(first === 'files' ? 'local' : 'worktree');
      await expect(page.getByRole('button', { name: '移除 说明.md' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
      await page.getByRole('button', { name: '保存草稿' }).click();
      await expect(page.locator('.project-meta')).toContainText('说明.md');
      await page.reload();
      await expect(page.locator('.project-meta')).toContainText('说明.md');
      await page.getByRole('link', { name: '新工作', exact: true }).click();
      await expect(page.locator('.material-item')).toHaveCount(0);
    } finally {
      await page.close();
      await app.stop();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });
