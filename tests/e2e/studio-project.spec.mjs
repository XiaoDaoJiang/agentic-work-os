import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '../../apps/server/dist/app.js';

async function projectDraft(page, firstDirectory = 'C:/fixture/calendar') {
  const dir = mkdtempSync(join(tmpdir(), 'workos-project-retry-'));
  const app = await createApplication({
    databasePath: join(dir, 'demo.sqlite'),
    port: 0,
    intervalMs: 20,
    staticDir: resolve('apps/web/dist'),
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const folder = page.getByLabel('工作目录 1', { exact: true });
  const toggle = page.getByRole('checkbox', { name: '修改目录中的文件' });
  async function loseReceipt(action) {
    let dropped = false;
    await page.route('**/api/tasks', async (route) => {
      if (dropped || route.request().method() !== 'POST') return route.continue();
      const saved = await route.fetch();
      expect(saved.status()).toBe(201);
      dropped = true;
      await route.abort('failed');
    });
    await button(action).click();
    await expect(page.getByRole('alert').first()).toContainText('保存结果尚未确认');
  }
  const fill = async () => {
    await page.getByLabel('你想完成什么？', { exact: true }).fill('校对活动通知');
    await button('添加工作目录').click();
    if (firstDirectory) await folder.fill(firstDirectory);
    await toggle.check();
  };
  await page.goto(app.origin);
  await fill();
  return {
    app,
    button,
    folder,
    toggle,
    fill,
    loseReceipt,
    close: async () => {
      await page.close();
      await app.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

for (const method of ['fill', 'pressSequentially']) {
  test('first directory keeps the criteria entered before the path via ' + method, async ({ page }) => {
    const { app, button, folder, close } = await projectDraft(page, '');
    try {
      await page.locator('.project-input summary').click();
      const criteria = page.getByLabel('完成标准（每行一条）');
      const command = page.getByLabel('检查命令（仅保存）');
      const timeout = page.getByLabel('检查超时（秒）');
      const text = 'The sealed result can be replayed and downloaded';
      await criteria.fill(text);
      await command.fill('DO_NOT_RUN');
      await timeout.fill('123');
      await folder[method]('C:/fixture/first');
      await folder.press('Tab');
      await expect(criteria).toHaveValue(text);
      await expect(command).toHaveValue('DO_NOT_RUN');
      await expect(timeout).toHaveValue('123');
      await button('保存草稿').click();
      await expect(page).toHaveURL(/#task=/);
      expect(app.store.listTasks()).toMatchObject([
        {
          repository_path: 'C:/fixture/first',
          definition_of_done: [text],
          verification_draft: { command: 'DO_NOT_RUN', timeout_seconds: 123 },
        },
      ]);
      expect(app.store.listRuns()).toHaveLength(0);
    } finally {
      await close();
    }
  });
}

test('retrying an unacknowledged project after reload saves once and a fresh identical project stays independent', async ({
  page,
}) => {
  const { app, button, fill, loseReceipt, close } = await projectDraft(page);
  try {
    const save = button('保存草稿');
    await loseReceipt('保存草稿');
    const tasks = async () => (await page.request.get(app.origin + '/api/tasks')).json();
    const original = await tasks();
    expect(original).toHaveLength(1);
    await page.reload();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page).toHaveURL(/#task=/);
    expect(await tasks()).toEqual(original);
    await page.getByRole('link', { name: '新工作', exact: true }).click();
    await fill();
    await save.click();
    await expect(page).toHaveURL(/#task=/);
    expect(await tasks()).toHaveLength(2);
    expect(app.store.listRuns()).toHaveLength(0);
  } finally {
    await close();
  }
});

test('retrying one saved project and its first attempt from two tabs never starts it twice', async ({
  page,
}) => {
  const { app, button, loseReceipt, close } = await projectDraft(page);
  try {
    await loseReceipt('开始演示');
    expect(app.store.listRuns()).toHaveLength(0);
    const popup = page.waitForEvent('popup');
    await page.evaluate(() => void window.open('/', '_blank'));
    const other = await popup;
    await expect(other.getByRole('checkbox', { name: '修改目录中的文件' })).toBeChecked();
    await button('开始演示').click();
    await expect(page.getByTestId('run-state')).toHaveText('模拟成功');
    await other.getByRole('button', { name: '开始演示', exact: true }).click();
    await expect(other.getByTestId('run-state')).toHaveText('模拟成功');
    expect(other.url()).toBe(page.url());
    expect(app.store.listRuns()).toHaveLength(1);
    expect(app.store.listTasks()).toHaveLength(1);
    await other.close();
  } finally {
    await close();
  }
});

test('another edit before retry cannot be replaced or started from the original form', async ({ page }) => {
  const { app, button, loseReceipt, close } = await projectDraft(page);
  try {
    await loseReceipt('开始演示');
    const [{ id, definition_of_done, repository_path, verification_draft }] = app.store.listTasks();
    app.store.updateTask(id, { goal: '新的目标', definition_of_done, repository_path, verification_draft });
    await button('开始演示').click();
    await expect(page.getByRole('alert').first()).toContainText('已保存的工作与这次要求不同');
    await expect(page.getByLabel('你想完成什么？')).toHaveValue('校对活动通知');
    expect(app.store.listTasks().map((t) => t.goal)).toEqual(['新的目标']);
    expect(app.store.listRuns()).toHaveLength(0);
  } finally {
    await close();
  }
});

test('restored options require fresh confirmation before a verification command may run', async ({
  page,
}) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: { real_execution: true, accept: true, accepted_delivery: true, codex_profile: { reason: '' } },
    }),
  );
  const { app, button, folder, toggle, close } = await projectDraft(page);
  try {
    await button('本机 Codex').click();
    await page.locator('.project-input summary').click();
    await page.getByLabel('检查命令（仅保存）').fill('DO_NOT_RUN');
    const agree = page.getByRole('checkbox', { name: /本次执行验证/ });
    await agree.check();
    await toggle.uncheck();
    await toggle.check();
    await expect(agree).not.toBeChecked();
    await agree.check();
    await button('演示').click();
    await button('本机 Codex').click();
    await expect(agree).not.toBeChecked();
    await agree.check();
    await folder.fill('C:/fixture/other');
    await expect(agree).toHaveCount(0);
    expect(app.store.listRuns()).toHaveLength(0);
  } finally {
    await close();
  }
});

test('same-directory toggle remembers unsent options but never transfers commands to other directories or simple work', async ({
  page,
}) => {
  const { button, folder, toggle, close } = await projectDraft(page);
  try {
    const options = page.locator('.project-input summary');
    const criteria = page.getByLabel('完成标准（每行一条）');
    const command = page.getByLabel('检查命令（仅保存）');
    const timeout = page.getByLabel('检查超时（秒）');
    await options.click();
    await criteria.fill('核对日期');
    await command.fill('DO_NOT_RUN');
    await timeout.fill('123');
    await toggle.uncheck();
    await page.reload();
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await options.click();
    await expect(criteria).toHaveValue('核对日期');
    await expect(command).toHaveValue('DO_NOT_RUN');
    await expect(timeout).toHaveValue('123');
    await folder.fill('C:/fixture/invitations');
    await expect(command).toHaveValue('');
    await command.fill('DO_NOT_USE');
    await toggle.uncheck();
    const submitted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/works'));
    await button('开始演示').click();
    const data = (await submitted).postDataJSON();
    expect(data.directories).toEqual(['C:/fixture/invitations']);
    expect(JSON.stringify(data)).not.toContain('DO_NOT');
    expect(data).not.toHaveProperty('project');
    await expect(button('确认演示')).toBeVisible();
  } finally {
    await close();
  }
});

test('a changed project cannot be started from the new-work screen, existing page or stale editor', async ({
  page,
}) => {
  const { app, button, loseReceipt, close } = await projectDraft(page);
  try {
    await loseReceipt('开始演示');
    const [saved] = app.store.listTasks();
    const change = (goal) =>
      app.store.updateTask(saved.id, {
        goal,
        repository_path: 'C:/fixture/' + goal,
        definition_of_done: saved.definition_of_done,
        verification_draft: saved.verification_draft,
      });
    let revision = 1;
    await page.route('**/api/tasks/*/runs', async (route) => {
      if (route.request().method() === 'POST') change('target' + ++revision);
      await route.continue();
    });
    for (const version of [1, 2]) {
      const request = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith('/runs'),
      );
      await button('开始演示').click();
      const response = await request;
      expect(response.status()).toBe(409);
      expect(await response.request().headerValue('X-WorkOS-Task-Revision')).toBe(String(version));
      expect(app.store.listRuns()).toHaveLength(0);
      await expect(page.getByRole('main')).toContainText('C:/fixture/target' + (version + 1));
    }
    await button('编辑输入').click();
    const goal = page.locator('#goal');
    await goal.fill('本页修改');
    change('newest');
    await expect(page.getByRole('main')).toContainText('C:/fixture/newest');
    const patch = page.waitForResponse((r) => r.request().method() === 'PATCH');
    await button('保存修改').click();
    expect((await patch).status()).toBe(409);
    await expect(goal).toHaveValue('本页修改');
    await expect(page.locator('#task-input')).toContainText('其他页面');
    expect(app.store.getTask(saved.id).goal).toBe('newest');
  } finally {
    await close();
  }
});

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
