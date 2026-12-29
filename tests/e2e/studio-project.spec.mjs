import { chooseFolder } from './choose-folder.mjs';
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
  const toggle = page.getByLabel('执行位置', { exact: true });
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
    await chooseFolder(page, firstDirectory);
    await toggle.selectOption('worktree');
  };
  await page.goto(app.origin);
  await fill();
  return {
    app,
    button,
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

for (const method of ['cancel', 'same directory']) {
  test('keeps all user instructions after picker ' + method, async ({ page }) => {
    const { app, button, close } = await projectDraft(page, 'C:/fixture/first');
    try {
      const text = '请核对日期，检查方式根据实际情况决定。';
      await page.getByLabel('你想完成什么？').fill(text);
      await chooseFolder(page, method === 'cancel' ? null : 'C:/fixture/first');
      await expect(page.getByRole('button', { name: '更换工作目录' })).toBeFocused();
      await expect(page.getByLabel('你想完成什么？')).toHaveValue(text);
      await button('保存草稿').click();
      await expect(page).toHaveURL(/#task=/);
      expect(app.store.listTasks()).toMatchObject([
        {
          repository_path: 'C:/fixture/first',
          goal: text,
          workspace_mode: 'worktree',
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
    await expect(other.getByLabel('执行位置')).toHaveValue('worktree');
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
    const [{ id, workspace_mode, repository_path }] = app.store.listTasks();
    app.store.updateTask(id, { goal: '新的目标', workspace_mode, repository_path });
    await button('开始演示').click();
    await expect(page.getByRole('alert').first()).toContainText('已保存的工作与这次要求不同');
    await expect(page.getByLabel('你想完成什么？')).toHaveValue('校对活动通知');
    expect(app.store.listTasks().map((t) => t.goal)).toEqual(['新的目标']);
    expect(app.store.listRuns()).toHaveLength(0);
  } finally {
    await close();
  }
});

test('a real start sends the complete request without running a command from the text', async ({ page }) => {
  await page.route('**/api/session', async (route) =>
    route.fulfill({
      json: {
        ...(await (await route.fetch()).json()),
        workspace_modes: ['local', 'worktree'],
        real_execution: true,
        accept: true,
        accepted_delivery: true,
        codex_profile: { reason: '' },
      },
    }),
  );
  const { button, toggle, close } = await projectDraft(page);
  try {
    const text = '先分析失败原因，再决定是否运行 npm test。';
    await page.getByLabel('你想完成什么？').fill(text);
    await button('本机 Codex').click();
    await expect(page.getByRole('checkbox', { name: /执行验证/ })).toHaveCount(0);
    await toggle.selectOption('local');
    await toggle.selectOption('worktree');
    const saved = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/tasks'));
    const start = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/runs'));
    await button('开始工作').click();
    expect((await saved).postDataJSON()).toEqual({
      goal: text,
      workspace_mode: 'worktree',
      repository_path: 'C:/fixture/calendar',
      request_id: expect.any(String),
    });
    expect((await start).postDataJSON()).toEqual({ execution_mode: 'real', request_id: expect.any(String) });
  } finally {
    await close();
  }
});

test('editing a saved task has only one instruction and retains its workspace', async ({ page }) => {
  const { app, button, close } = await projectDraft(page);
  try {
    await button('保存草稿').click();
    await button('编辑输入').click();
    await expect(page.getByLabel(/检查命令|完成标准|检查超时/)).toHaveCount(0);
    await page.getByLabel('目标', { exact: true }).fill('改完后看一下实际效果');
    await button('保存修改').click();
    await expect(page.getByText('修改已保存', { exact: true })).toBeVisible();
    const [task] = app.store.listTasks();
    expect(task).toMatchObject({ goal: '改完后看一下实际效果', workspace_mode: 'worktree' });
    expect(task).not.toHaveProperty('verification_draft');
    expect(task).not.toHaveProperty('definition_of_done');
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
        workspace_mode: saved.workspace_mode,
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
    await chooseFolder(page, 'C:/fixture/calendar', true);
    await expect(input).toHaveValue('修正报名表的日期格式');
    await page.getByLabel('执行位置').selectOption('worktree');
    await page.reload();
    await expect(page.getByRole('button', { name: '更换工作目录' })).toHaveAttribute(
      'title',
      'C:/fixture/calendar',
    );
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
    await chooseFolder(page, 'C:/fixture/front');
    await page.reload();
    const one = page.getByRole('button', { name: '更换工作目录' });
    await expect(one).toHaveAttribute('title', 'C:/fixture/front');
    await expect(goal).toHaveValue('一起整理界面与服务的说明');
    await expect(page.getByRole('checkbox', { name: '修改目录中的文件' })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('folders.png') });
    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await chooseFolder(page, 'C:/fixture/back');
    await expect(one).toHaveCount(1);
    await button('移除工作目录').click();
    await goal.press('Control+Enter');
    await expect(button('确认演示')).toBeEnabled();
    await page.setViewportSize({ width: 1440, height: 900 });
    await button('归属与关联').click();
    await page.getByLabel('关联目录').fill('C:/fixture/front\nC:/fixture/back');
    await button('保存归属').click();
    await expect(page.getByText('已保存工作归属', { exact: true })).toBeVisible();
    await page.reload();
    await page.getByLabel('查看方式').selectOption('按目录');
    const records = page.getByRole('navigation', { name: '工作记录' });
    const rows = records.getByRole('link').filter({ hasText: '一起整理界面与服务的说明' });
    await expect(records).toContainText('C:/fixture/front');
    await expect(records).not.toContainText('C:/fixture/back');
    await expect(rows).toHaveCount(1);
    const folder = records.getByRole('button', { name: 'C:/fixture/front', exact: true });
    await folder.press('Enter');
    await expect(folder).toHaveAttribute('aria-expanded', 'false');
    await expect(rows).toHaveCount(0);
    await folder.press('Enter');
    await expect(rows).toHaveCount(1);
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill('back');
    await expect(page.getByRole('row')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: '新工作', exact: true }).click();
    await expect(one).toHaveCount(0);
    await records.getByRole('button', { name: '使用目录 C:/fixture/front 新建工作' }).click();
    await expect(one).toHaveAttribute('title', 'C:/fixture/front');
    await expect(goal).toBeFocused();
    await page.screenshot({ path: info.outputPath('from-folder.png') });
    await button('移除工作目录').click();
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
    await chooseFolder(page, 'C:/fixture/form');

    await page.getByLabel('执行位置').selectOption('worktree');
    await page.getByRole('link', { name: /撰写邮件/ }).click();
    await button('下次也这样做').click();
    await button('用这条做法新建').click();
    await expect(page.getByRole('alert')).toContainText('再选用做法');
    await button('引用到新工作').click();
    await expect(page.getByRole('alert')).toContainText('再引用成果');
    await home.click();
    await expect(goal).toHaveValue('修复下拉菜单');
    await expect(button('开始演示')).toBeEnabled();
    await expect(page.getByLabel('执行位置')).toHaveValue('worktree');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('sidebar keeps creation order when switching projects and updating an older task', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-order-'));
  const app = await createApplication({
    databasePath: join(dir, 'db.sqlite'),
    port: 0,
    staticDir: resolve('apps/web/dist'),
  });
  try {
    await page.setViewportSize({ width: 1127, height: 1020 });
    const create = (goal, folder) =>
      app.store.createTask({ goal, repository_path: 'C:/fixture/' + folder, workspace_mode: 'local' });
    const first = create('早期任务', 'alpha');
    await new Promise((resolve) => setTimeout(resolve, 15));
    create('中间任务', 'beta');
    await new Promise((resolve) => setTimeout(resolve, 15));
    create('最近任务', 'alpha');
    const records = page.getByRole('navigation', { name: '工作记录' });
    const rows = records.getByRole('link');
    const expected = [/最近任务/, /早期任务/, /中间任务/];
    await page.goto(app.origin);
    await page.getByLabel('查看方式').selectOption('按项目');
    await expect(rows).toHaveText(expected);
    for (const name of [/中间任务/, /早期任务/, /最近任务/]) {
      await rows.filter({ hasText: name }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
      await expect(rows).toHaveText(expected);
    }
    app.store.updateTask(first.id, {
      goal: '早期任务已修改',
      repository_path: 'C:/fixture/alpha',
      workspace_mode: 'local',
    });
    await page.reload();
    await page.getByLabel('查看方式').selectOption('工作树');
    await expect(rows).toHaveText([/最近任务/, /中间任务/, /早期任务已修改/]);
    for (let i = 0; i < 25; i++) create('后续任务' + i, 'beta');
    await page.reload();
    await page.getByLabel('查看方式').selectOption('工作树');
    await expect(rows).toHaveCount(28);
    await records.evaluate((nav) => {
      nav.scrollTop = nav.scrollHeight;
    });
    const before = await records.evaluate((nav) => nav.scrollTop);
    expect(before).toBeGreaterThan(0);
    await rows.filter({ hasText: '早期任务已修改' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('早期任务已修改');
    expect(await records.evaluate((nav) => nav.scrollTop)).toBe(before);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
