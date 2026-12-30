import { test as base, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '../../apps/server/dist/app.js';

const test = base.extend({
  page: async ({ page }, runTest) => {
    const dir = mkdtempSync(join(tmpdir(), 'workos-input-'));
    const app = await createApplication({
      port: 0,
      databasePath: join(dir, 'test.sqlite'),
      staticDir: resolve('apps/web/dist'),
      intervalMs: 15,
    });
    try {
      await page.goto(app.origin);
      await expect(page.getByRole('button', { name: /海边换书会海报/ })).toBeVisible();
      await runTest(page);
    } finally {
      await page.close();
      await app.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  },
});

async function moveWork(page, project) {
  await page.getByRole('button', { name: '归属与关联' }).click();
  await page.getByLabel('所属项目').fill(project);
  await page.getByRole('button', { name: '保存归属' }).click();
  await expect(page.getByText('已保存工作归属')).toBeVisible();
  await page.keyboard.press('Escape');
}

test('text material requires joining its project and a lost reply cannot clear a different draft', async ({
  page,
}) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = page.locator('#instruction');
  const start = button('开始演示');
  const home = page.getByRole('link', { name: '新工作', exact: true });
  const quote = '图书馆周末开放日的场地报价。请保留江北分馆的布置费和清洁费，另列投影设备租金。';
  await input.fill(quote);
  await start.click();
  await expect(button('引用到新工作')).toBeEnabled();
  const origin = page.url();
  await moveWork(page, '读书会');
  await button('引用到新工作').click();
  const goal = '交通另计';
  await input.fill(goal);
  const join = page.getByRole('checkbox', { name: '同意将新工作加入「读书会」' });
  await expect(join).not.toBeChecked();
  await expect(start).toBeDisabled();
  await join.press('Space');
  await page.getByRole('button', { name: /海边换书会海报/ }).click();
  await button('恢复原文').click();
  await expect(join).toBeChecked();
  await expect(input).toHaveValue(goal);
  const posts = [];
  let created;
  await page.route('**/api/works', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().postDataJSON());
    if (posts.length !== 1) return route.continue();
    created = await (await route.fetch()).json();
    await route.abort('connectionreset');
  });
  await start.click();
  const retry = button('重试上次提交');
  await expect(retry).toBeEnabled();
  await page.reload();
  await expect(join).toBeChecked();
  expect(posts[0].instruction).toBe(goal);
  expect(Object.keys(posts[0].textSource).sort()).toEqual(['attemptId', 'project', 'sha256', 'workId']);
  const recovery = page.getByRole('region', { name: '未确认的提交' });
  await expect(recovery).toContainText('与当前草稿是同一份文字材料');
  await expect(recovery).not.toContainText(posts[0].requestId);
  await expect(recovery).toContainText(quote);
  await expect(recovery).toContainText('读书会');
  await expect(recovery).toContainText('第 1 次成果');
  await button('移除').click();
  await expect(recovery).toContainText('当前草稿未选文字材料');
  await retry.click();
  await expect(page).toHaveURL(new RegExp(created.work.id));
  const material = page.getByRole('group', { name: '本次文字材料' });
  await expect(material).toContainText(quote);
  await expect(material).toContainText('尚未提供');
  expect(posts).toEqual([posts[0], posts[0]]);
  const budget = page.url();
  await moveWork(page, '新项目');
  await expect(material).toContainText('无法查看原稿');
  await expect(material.getByRole('link')).toHaveCount(0);
  await home.click();
  await expect(input).toHaveValue(goal);
  await expect(button('转为普通文字')).toHaveCount(0);
  await page.goto(origin);
  await button('引用到新工作').click();
  await expect(join).toBeVisible();
  await page.goto(origin);
  await moveWork(page, '其他项目');
  await home.click();
  await expect(input).toHaveValue(goal);
  await expect(page.getByRole('group', { name: '选用的文字材料' })).toContainText('无法查看原稿');
  await expect(start).toBeDisabled();
  await button('移除').click();
  await expect(start).toBeEnabled();
  await page.goto(budget);
  await expect(material).toContainText('尚未提供');
  await expect(material).not.toContainText(quote);
  await expect(material.getByRole('link')).toHaveCount(0);
});

test('pending budgets identify their own quotes after reload and only recover a hidden source if started', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = page.locator('#instruction');
  const home = page.getByRole('link', { name: '新工作', exact: true });
  const quote = '图书馆场租 800 元';
  const projects = ['海滨读书会', '江北读书会'];
  const originals = [];
  for (const project of projects) {
    await input.fill(quote);
    await button('开始演示').click();
    await moveWork(page, project);
    originals.push(page.url());
    await home.click();
  }
  const posts = [];
  let accepted;
  await page.route('**/api/works', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().postDataJSON());
    if (posts.length === 1) accepted = await (await route.fetch()).json();
    if (posts.length <= 2) return route.abort('connectionreset');
    return route.continue();
  });
  const pending = page.getByRole('region', { name: '未确认的提交' });
  const rows = pending.getByRole('listitem');
  const goals = ['计算预算', '列出明细'];
  for (const [i, url] of originals.entries()) {
    await page.goto(url);
    await button('引用到新工作').click();
    await input.fill(goals[i]);
    await page.getByRole('checkbox', { name: /同意将新工作/ }).check();
    await button('开始演示').click();
    await expect(rows).toHaveCount(i + 1);
    if (i === 0) await button('移除').click();
  }
  const [first, second] = goals.map((hasText) => rows.filter({ hasText }));
  await input.fill(goals[0]);
  await button('开始演示').click();
  const conflict = page.getByRole('alert');
  await expect(conflict).toContainText('这份要求已按其他方式提交');
  await expect(conflict).not.toContainText(quote);
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('pending-pc-conflict.png') });
  await expect(rows).toHaveCount(2);
  expect(posts).toHaveLength(2);
  await button('移除').click();
  await input.fill('留给下一份预算的草稿');
  await page.clock.install();
  await page.reload();
  for (const [i, row] of [first, second].entries()) {
    await expect(row).toContainText(projects[i]);
    await expect(row).not.toContainText(projects[1 - i]);
    await expect(row).toContainText(quote);
    await expect(row).toContainText('同名第 ' + (i + 1) + ' 项');
    await expect(row).toContainText('第 1 次成果');
    await expect(row).not.toContainText(posts[i].textSource.workId);
    await expect(row).not.toContainText(posts[i].textSource.attemptId);
  }
  await expect(pending).toContainText('已开始会找回，未开始将按原要求开始');
  await expect(first).toContainText('已开始');
  await expect(second).toContainText('未开始');
  await expect(second.getByRole('button', { name: /重试/ })).toBeEnabled();
  expect(await pending.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('pending-pc.png'), fullPage: true });
  expect(posts).toHaveLength(2);

  const reads = [];
  const observe = (request) => reads.push(new URL(request.url()).pathname);
  page.on('request', observe);
  await expect
    .poll(async () => {
      await page.clock.fastForward(8000);
      return reads.filter((path) => path === '/api/works').length;
    })
    .toBeGreaterThanOrEqual(2);
  page.off('request', observe);
  expect(
    reads.filter((path) => path.startsWith('/api/work-submissions/') || path.endsWith('/source')),
  ).toEqual([]);

  const check = '**/api/work-submissions/' + posts[1].requestId;
  await page.route(check, (route) => route.abort());
  await second.getByRole('button', { name: /重试/ }).click();
  await expect(second).toContainText('无法');
  await expect(second).not.toContainText(quote);
  await expect(second.getByRole('button', { name: /重试/ })).toHaveCount(0);
  await expect(first).toContainText(projects[0]);
  expect(posts).toHaveLength(2);
  await page.unroute(check);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(pending).toHaveCount(0);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(second).toContainText(projects[1]);
  await page.goto(originals[1]);
  await moveWork(page, '新项目');
  await page.goto(originals[0]);
  await moveWork(page, '新项目');
  await home.click();
  await page.reload();
  await expect(first).toContainText('无法查看原稿');
  await expect(second).toContainText('无法查看原稿');
  await expect(second).toContainText('未开始');
  await expect(pending).not.toContainText(quote);
  for (const project of projects) await expect(pending).not.toContainText(project);
  await expect(first.getByRole('button', { name: '核对原提交' })).toBeEnabled();
  await expect(second.getByRole('button', { name: /重试|核对原提交/ })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('pending-pc-unavailable.png'), fullPage: true });
  await page.goto(originals[1]);
  await moveWork(page, projects[1]);
  await home.click();
  await expect(second).toContainText(projects[1]);
  await second.getByRole('button', { name: /重试/ }).click();
  await expect(page.getByRole('group', { name: '本次文字材料' })).toContainText(projects[1]);
  expect(posts).toEqual([posts[0], posts[1], posts[1]]);
  await home.click();
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(first).toContainText('无法查看原稿');
  await expect(first).not.toContainText(projects[0]);
  await expect(first).not.toContainText(quote);
  await first.getByRole('button', { name: '核对原提交' }).press('Enter');
  await expect(page).toHaveURL(new RegExp(accepted.work.id));
  expect(new URL(page.url()).searchParams.get('runId')).toBe(accepted.current.id);
  await expect(page.getByRole('group', { name: '本次文字材料' })).toContainText('无法查看原稿');
  await home.click();
  await expect(input).toHaveValue('留给下一份预算的草稿');
  await expect(pending).toHaveCount(0);
  expect(posts).toHaveLength(3);
});

test('draft and history links stop opening an original moved to another project in a different tab', async ({
  page,
}) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const title = '图书馆场地报价';
  await page.locator('#instruction').fill(title);
  await button('开始演示').click();
  await button('继续修改').click();
  await page.locator('#revision').fill('附上押金');
  await button('开始修改（演示）').click();
  await expect(page.getByRole('link', { name: /第 2 次/ })).toBeVisible();
  const editor = await page.context().newPage();
  await editor.goto(page.url());
  await page.getByRole('link', { name: /第 1 次/ }).click();
  await expect(page.getByRole('link', { name: '查看最新版本' })).toBeVisible();
  const original = page.url();
  await button('引用到新工作').click();
  await page.locator('#instruction').fill('计算交通费');
  await button('开始演示').click();
  const history = page.getByRole('group', { name: '本次文字材料' });
  const link = history.getByRole('link', { name: '查看原稿' });
  await expect(link).toBeVisible();
  const budget = page.url();
  await link.press('Enter');
  await expect(page).toHaveURL(original);
  await page.goBack();
  await expect(link).toBeVisible();

  const draft = await page.context().newPage();
  await draft.goto(original);
  await draft.getByRole('button', { name: '引用到新工作' }).click();
  await draft.locator('#instruction').fill('待核对的预算');
  const selected = draft.getByRole('group', { name: '选用的文字材料' });
  await expect(selected).toContainText(title);
  await moveWork(editor, '另一个项目');
  await link.press('Enter');
  await expect(history).toContainText('无法查看原稿');
  await expect(history).toContainText('尚未提供');
  await expect(history).not.toContainText(title);
  await expect(link).toHaveCount(0);
  await expect(page).toHaveURL(budget);
  await selected.getByRole('link', { name: '查看原稿' }).click({ button: 'middle' });
  await expect(selected).toContainText('无法查看原稿');
  await expect(selected).not.toContainText(title);
  await expect(draft.locator('#instruction')).toHaveValue('待核对的预算');
  await expect(draft.getByRole('button', { name: '开始演示' })).toBeDisabled();
  expect(page.context().pages()).toHaveLength(3);
  await draft.close();
  await editor.close();
});

for (const [cause, action] of [
  ['moved', '转为普通文字'],
  ['moved', '开始演示'],
  ['moved', '重试上次提交'],
  ['denied', '重试上次提交'],
]) {
  test(`a ${cause} text source stays selected but unavailable after ${action}`, async ({ page }) => {
    const button = (name) => page.getByRole('button', { name, exact: true });
    const input = page.locator('#instruction');
    const selected = page.getByRole('group', { name: '选用的文字材料' });
    await input.fill('场地报价');
    await button('开始演示').click();
    await expect(button('引用到新工作')).toBeVisible();
    const original = page.url();
    await button('引用到新工作').click();
    await expect(selected).toContainText('场地报价');
    await input.fill('另计交通费');
    const pending = page.getByRole('region', { name: '未确认的提交' });
    let posts = 0;
    if (action === '重试上次提交') {
      await page.route('**/api/works', (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        posts++;
        return route.abort('connectionreset');
      });
      await button('开始演示').click();
      await expect(pending).toContainText('未开始');
      await expect(button(action)).toBeEnabled();
      const check = cause === 'denied' ? '**/api/works/*/source?*' : '**/api/work-submissions/*';
      await page.route(check, (route) => route.abort(), { times: 1 });
      await button(action).click();
      await expect(pending).toContainText('场地报价');
      await expect(button('开始演示')).toBeEnabled();
    }
    if (cause === 'denied') {
      await page.route('**/api/works/*/source?*', (route) =>
        route.fulfill({ status: 409, json: { code: 'TEXT_SOURCE_UNAVAILABLE' } }),
      );
    } else {
      const editor = await page.context().newPage();
      await editor.goto(original);
      await moveWork(editor, '其他项目');
      await editor.close();
    }

    await button(action).click();
    if (action === '重试上次提交') {
      await expect(pending).toContainText('无法查看原稿');
      await expect(pending).not.toContainText('场地报价');
      await expect(pending.getByRole('button', { name: /重试|核对原提交/ })).toHaveCount(0);
      expect(posts).toBe(1);
    }
    await expect(selected).toContainText('无法查看原稿');
    await expect(selected).not.toContainText('场地报价');
    await expect(selected.getByRole('link')).toHaveCount(0);
    await expect(button('转为普通文字')).toBeDisabled();
    await expect(button('开始演示')).toBeDisabled();
    await expect(button('重新核对原稿')).toBeEnabled();
    await expect(page.getByRole('alert')).toHaveCount(1);
    await button('移除').click();
    await expect(input).toHaveValue('另计交通费');
    await expect(button('开始演示')).toBeEnabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
}

test('a temporary source read failure can be rechecked without converting the text', async ({ page }) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = page.locator('#instruction');
  await input.fill('图书馆报价');
  await button('开始演示').click();
  await button('引用到新工作').click();
  await input.fill('交通另计');
  await page.route('**/api/works/*/source?*', (route) => route.abort(), { times: 1 });
  await button('转为普通文字').click();
  await expect(button('开始演示')).toBeDisabled();
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(page.getByRole('alert')).toContainText(/重新核对原稿.*仍.*项目.*移除/);
  await button('重新核对原稿').click();
  await expect(button('转为普通文字')).toBeEnabled();
  await expect(button('开始演示')).toBeEnabled();
  await expect(input).toHaveValue('交通另计');
});

for (const colorScheme of ['light', 'dark']) {
  for (const width of [1440, 320]) {
    test(`composer fits the viewport and keeps IME input local at ${width} in ${colorScheme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
      await page.emulateMedia({ colorScheme });
      const input = page.getByRole('textbox', { name: '你想完成什么？' });
      const start = page.getByRole('button', { name: '开始演示' });
      const posts = [];
      page.on('request', (req) => {
        if (req.method() === 'POST') posts.push(req.postDataJSON());
      });
      await page.screenshot({ path: info.outputPath('home.png'), animations: 'disabled' });
      await expect(start).toBeDisabled();
      const emptyHeight = (await input.boundingBox()).height;
      await input.fill('分组做周末手工\n'.repeat(40));
      await input.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
      await expect(start).toBeEnabled();
      await expect(start).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath('long.png'), animations: 'disabled' });
      expect((await input.boundingBox()).height).toBeGreaterThan(emptyHeight);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.getByRole('button', { name: /海边换书会海报/ }).click();
      await expect(input).toHaveAccessibleDescription(/预设/);
      await expect(input).toBeFocused();
      await expect(start).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath('example.png'), animations: 'disabled' });
      expect(posts).toHaveLength(0);
      await input.press('Control+Enter');
      await expect(page.getByRole('button', { name: '确认演示' })).toBeEnabled();
      expect(posts).toHaveLength(1);
      expect(posts[0].mode).toBe('demo');
      await page.getByRole('link', { name: '新工作', exact: true }).click();
      await expect(input).toHaveValue('分组做周末手工\n'.repeat(40));
    });
  }
}

test('each unanswered creation can be retried or dismissed without replacing the current draft', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const posts = [];
  await page.route('**/api/works', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().postDataJSON());
    if (posts.length <= 2) return route.abort();
    return route.continue();
  });
  const input = page.getByRole('textbox', { name: '你想完成什么？' });
  const start = page.getByRole('button', { name: '开始演示' });
  const retry = page.getByRole('button', { name: /^重试(这份|上次)提交$/ });
  const first = '安排春游路线';
  const second = '挑选博物馆';
  const draft = '列出备选餐厅';
  for (const goal of [first, second]) {
    await input.fill(goal);
    await start.click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(start).toBeEnabled();
  }
  await input.fill(draft);
  await page.reload();
  await expect(input).toHaveValue(draft);
  await page.screenshot({ path: info.outputPath('two.png'), fullPage: true });
  await expect(retry).toHaveCount(2);
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(posts).toHaveLength(2);
  const item = (text) => page.getByRole('listitem').filter({ hasText: text });
  await expect(item(first)).toContainText('演示');
  await item(first).getByRole('button', { name: '重试这份提交' }).click();
  await expect(page.getByRole('heading', { name: first })).toBeVisible();
  await page.getByRole('link', { name: '新工作', exact: true }).click();
  await expect(input).toHaveValue(draft);
  await expect(retry).toHaveCount(1);
  await item(second).getByRole('button', { name: '忽略提示' }).click();
  await page.reload();
  await expect(input).toHaveValue(draft);
  await expect(retry).toHaveCount(0);
  expect(posts).toHaveLength(3);
  expect(posts[2]).toEqual(posts[0]);
  await input.fill(second);
  await start.click();
  await expect(page.getByRole('heading', { name: second })).toBeVisible();
  expect(posts[3]).toEqual(posts[1]);
});

test('an unconfirmed revision never retries from another version', async ({ page }, info) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = page.getByRole('textbox', { name: '这次想改什么？' });
  const posts = [];
  await page.route('**/api/works/*/revise', async (route) => {
    posts.push(route.request().postDataJSON());
    if (posts.length === 1) return route.abort();
    return route.continue();
  });
  await page.getByRole('textbox', { name: '你想完成什么？' }).fill('准备春游');
  await button('开始演示').click();
  await button('继续修改').click();
  await input.fill('安排徒步路线');
  await button('开始修改（演示）').click();
  await expect(button('重试上次提交')).toBeEnabled();
  await input.fill('改成骑行');
  await button('开始修改（演示）').click();
  await expect(page.getByRole('link', { name: /第 2 次/ })).toBeVisible();
  await page.reload();
  await expect(button('继续修改')).toBeEnabled();
  await page.screenshot({ path: info.outputPath('version.png') });
  await expect(button('重试上次提交')).toHaveCount(0);
  const item = page.getByRole('listitem').filter({ hasText: '安排徒步路线' });
  await expect(item).toContainText('第 1 次');
  await expect(item).toContainText('无法重试');
  await item.getByRole('button', { name: '忽略提示' }).click();
  await page.reload();
  await expect(button('继续修改')).toBeEnabled();
  await expect(item).toHaveCount(0);
  expect(posts).toHaveLength(2);
});

for (const confirmFirst of [false, true]) {
  test(
    'a matching successor can be checked after a lost reply, confirm result first: ' + confirmFirst,
    async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      const button = (name) => page.getByRole('button', { name, exact: true });
      const posts = [];
      let created;
      await page.route('**/api/works/*/revise', async (route) => {
        posts.push(route.request().postDataJSON());
        if (posts.length > 1) return route.continue();
        const reply = await route.fetch();
        expect(reply.ok()).toBe(true);
        created = await reply.json();
        await route.abort('connectionreset');
      });
      await page.getByRole('textbox', { name: '你想完成什么？' }).fill('做春游计划');
      await button('开始演示').click();
      await button('继续修改').click();
      await page.getByRole('textbox', { name: '这次想改什么？' }).fill('列一个活动表');
      await button('开始修改（演示）').click();
      const reconcile = button('核对原提交');
      const latest = page.getByRole('link', { name: /第 2 次/ });
      await expect(reconcile).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('alert')).toHaveCount(0);
      if (confirmFirst) {
        await button('确认演示').click();
        await expect(latest).toContainText('演示已确认');
      }
      await page.reload();
      await expect(latest).toBeVisible();
      await expect(page.getByRole('heading', { name: /提交待核对/ })).toBeVisible();
      const item = page.getByRole('listitem').filter({ hasText: '列一个活动表' });
      await expect(item).toContainText('核对');
      expect(posts).toHaveLength(1);
      await reconcile.press('Enter');
      await expect(reconcile).toHaveCount(0);
      if (confirmFirst) await expect(latest).toContainText('演示已确认');
      else await expect(button('确认演示')).toBeEnabled();
      expect(posts).toHaveLength(2);
      expect(posts[1]).toEqual(posts[0]);
      const data = await (
        await page.request.get(new URL('/api/works/' + created.work.id, page.url()).href)
      ).json();
      expect(data.history).toHaveLength(2);
      expect(data.current.id).toBe(created.current.id);
    },
  );
}

test('retrying a sample preserves a newer draft under that sample', async ({ page }) => {
  const sample = page.getByRole('button', { name: /海边换书会海报/ });
  const input = page.getByRole('textbox', { name: '你想完成什么？' });
  const draft = '保留这份新草稿';
  await page.route('**/api/works', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue(),
  );
  await sample.click();
  await input.press('Control+Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.unroute('**/api/works');
  await input.fill(draft);
  await sample.click();
  await expect(page.getByRole('button', { name: '恢复原文' })).toBeVisible();
  await page.getByRole('button', { name: '重试上次提交' }).click();
  await expect(page.getByRole('button', { name: '确认演示' })).toBeVisible();
  await page.getByRole('link', { name: '新工作', exact: true }).click();
  await expect(input).toHaveValue(draft);
});

test('a pending Codex request cannot silently change modes or block an explicit demo after dismissal', async ({
  page,
}) => {
  const goal = '写春游通知';
  await page.evaluate((instruction) => {
    sessionStorage.setItem(
      'workos:studio:submissions',
      JSON.stringify({
        original: { requestId: 'original', scope: 'create', data: { instruction, mode: 'codex' } },
      }),
    );
  }, goal);
  const posts = [];
  await page.route('**/api/works', (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const post = route.request().postDataJSON();
    posts.push(post);
    return post.mode === 'demo' ? route.continue() : route.abort();
  });
  await page.reload();
  const item = page.getByRole('listitem').filter({ hasText: goal });
  await expect(item).toContainText('本机 Codex');
  await expect(item.getByRole('button', { name: /重试/ })).toBeDisabled();
  await page.getByRole('textbox', { name: '你想完成什么？' }).fill(goal);
  const start = page.getByRole('button', { name: '开始演示' });
  await start.click();
  await expect(page.getByRole('alert')).toContainText('其他方式');
  await item.getByRole('button', { name: '忽略提示' }).click();
  expect(posts).toHaveLength(0);
  await start.click();
  await expect(page.getByRole('heading', { name: goal })).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].mode).toBe('demo');
  expect(posts[0].requestId).not.toBe('original');
});

test('two revisions stay with their work and original attempt across drafts and reloads', async ({
  page,
}, info) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = page.getByRole('textbox', { name: '你想完成什么？' });
  const editor = page.getByRole('textbox', { name: '这次想改什么？' });
  const posts = [];
  for (const title of ['春游', '秋游']) {
    await input.fill(title);
    await button('开始演示').click();
    await button('继续修改').click();
    await editor.fill(title + '草稿');
    await page.getByRole('link', { name: '新工作', exact: true }).click();
  }
  await input.fill('夏令营');
  await page.route('**/api/works/*/revise', (route) => {
    posts.push(route.request().postDataJSON());
    return posts.length <= 2 ? route.abort() : route.continue();
  });
  await page.getByRole('link', { name: /春游/ }).click();
  await button('继续修改').click();
  await expect(editor).toHaveValue('春游草稿');
  for (const text of ['上午骑行', '下午徒步']) {
    await editor.fill(text);
    await button('开始修改（演示）').click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(button('开始修改（演示）')).toBeEnabled();
  }
  await page.reload();
  const recovery = page.getByRole('region', { name: '未确认的提交' });
  await expect(recovery.getByRole('listitem')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('revisions.png') });
  await page.getByRole('link', { name: /秋游/ }).click();
  await button('继续修改').click();
  await expect(editor).toHaveValue('秋游草稿');
  await expect(recovery).toHaveCount(0);
  await page.goBack();
  const first = recovery.getByRole('listitem').filter({ hasText: '上午骑行' });
  await expect(first).toContainText('第 1 次');
  expect(posts).toHaveLength(2);
  await first.getByRole('button', { name: /重试/ }).click();
  await expect(page.getByRole('link', { name: /第 2 次/ })).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(posts[2]).toEqual(posts[0]);
  await expect(recovery.getByRole('button', { name: /重试/ })).toHaveCount(0);
  await page.getByRole('link', { name: '新工作', exact: true }).click();
  await expect(input).toHaveValue('夏令营');
});

test('offline startup shows one connection error and only retries after an explicit click', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const posts = [];
  page.on('request', (req) => {
    if (req.method() === 'POST') posts.push(req.postDataJSON());
  });
  const input = page.getByRole('textbox', { name: '你想完成什么？' });
  const start = page.getByRole('button', { name: '开始演示' });
  const goal = '徒步'.repeat(2000);
  await input.fill(goal);
  await expect(start).toBeEnabled();
  await page.context().setOffline(true);
  await start.click();
  const error = page.getByRole('alert');
  await expect(error.getByRole('button', { name: '重新读取' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('offline.png'), animations: 'disabled', fullPage: true });
  expect((await error.innerText()).match(/无法连接本地服务/g)).toHaveLength(1);
  await expect(start).toBeInViewport({ ratio: 1 });
  await page.context().setOffline(false);
  await page.reload();
  await expect(input).toHaveValue(goal);
  await expect(start).toBeEnabled();
  expect(posts).toHaveLength(1);
  await page.getByRole('button', { name: '重试上次提交' }).click();
  await expect(page.getByRole('button', { name: '确认演示' })).toBeEnabled();
  expect(posts).toHaveLength(2);
  expect(posts[0]).toEqual(posts[1]);
});

for (const width of [1280, 1440]) {
  test('W1 W2 retain the whole oversized request and revision at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
    const posts = [];
    page.on('request', (r) => {
      if (r.method() === 'POST') posts.push(r.postDataJSON());
    });
    const extra = '议题'.repeat(13),
      exact = '甲'.repeat(3994) + '末尾限五百元';
    expect(exact.length).toBe(4000);
    for (const phase of ['create', 'revise']) {
      const revising = phase === 'revise';
      const start = page.getByRole('button', { name: revising ? '开始修改（演示）' : '开始演示' });
      const edit = page.getByRole('button', { name: '继续修改', exact: true });
      if (revising) await edit.click();
      const field = page.locator(revising ? '#revision' : '#instruction');
      await field.focus();
      await page.keyboard.insertText(extra + exact);
      expect(await field.inputValue().then((v) => v.length)).toBe(4026);
      await expect(field).toHaveAccessibleDescription(/超出 26 个字符/);
      await expect(start).toBeDisabled();
      await field.press('Control+Enter');
      await page.reload();
      if (revising) await edit.click();
      await expect(field).toHaveValue(extra + exact);
      expect(posts).toHaveLength(revising ? 1 : 0);
      await field.fill(exact);
      await expect(start).toBeEnabled();
      await field.press('Control+Enter');
      await expect(edit).toBeVisible();
      expect(posts).toHaveLength(revising ? 2 : 1);
      expect(posts.at(-1).instruction).toBe(exact);
      expect(posts.at(-1)).not.toHaveProperty('materials');
    }
  });
}

const note = { name: '预算.md', mimeType: 'text/markdown', buffer: Buffer.from('不得超过五百元') };
const photo = {
  name: '海边.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQMAAAAl21bKAAAAA1BMVEX///+nxBvIAAAACklEQVQI12NgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==',
    'base64',
  ),
};
async function mockLocal(page) {
  const posts = [];
  await page.route('**/api/session', (r) =>
    r.fulfill({ json: { real_execution: true, accept: true, accepted_delivery: true } }),
  );
  await page.route(/\/api\/works(?:[/?].*)?$/, (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    posts.push(r.request().postDataJSON());
    return r.abort('connectionreset');
  });
  await page.reload();
  return posts;
}

test('W1 W2 material selection never submits a partial draft and retries the exact attachment', async ({
  page,
}) => {
  const posts = await mockLocal(page);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = page.locator('#instruction');
  await field.fill('按图撰写介绍，核对预算');
  const chooser = page.waitForEvent('filechooser');
  await button('添加材料').press('Enter');
  await (await chooser).setFiles([note, photo]);
  await expect(button('移除 预算.md')).toBeVisible();
  await expect(button('开始演示')).toBeDisabled();
  await field.press('Control+Enter');
  await button('本机 Codex').click();
  await button('移除 海边.png').click();
  await button('开始工作').click();
  const retry = button('重试上次提交');
  await expect(retry).toBeEnabled();
  expect(posts).toHaveLength(1);
  expect(posts[0].materials).toEqual([
    { name: note.name, mimeType: note.mimeType, base64: note.buffer.toString('base64') },
  ]);
  await button('移除 预算.md').click();
  await page.locator('input[type=file]').setInputFiles(photo);
  await expect(button('移除 海边.png')).toBeVisible();
  await retry.click();
  await expect(retry).toBeEnabled();
  expect(posts[1]).toEqual(posts[0]);
  await page.reload();
  await expect(field).toHaveValue('按图撰写介绍，核对预算');
  await expect(retry).toBeDisabled();
  await button('本机 Codex').click();
  await expect(button('开始工作')).toBeDisabled();
  await expect(page.getByText(/请重新选择/).first()).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(note);
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(retry).toBeEnabled();
  expect(posts[2]).toEqual(posts[0]);
});

test('W1 rejects duplicate names and over-budget materials without silently dropping files', async ({
  page,
}) => {
  const posts = await mockLocal(page);
  const input = page.locator('input[type=file]');
  await page.locator('#instruction').fill('做一个摘要');
  await page.getByRole('button', { name: '本机 Codex' }).click();
  const start = page.getByRole('button', { name: '开始工作' });
  await expect(input).toHaveCount(1);
  await input.setInputFiles([note, { ...note, name: '预算.MD' }]);
  await expect(page.getByText(/同名/)).toBeVisible();
  await expect(start).toBeDisabled();
  await input.setInputFiles([{ ...note, buffer: Buffer.alloc(8 * 1024 * 1024 + 1) }]);
  await expect(page.getByText(/超出 8 MiB/)).toBeVisible();
  await expect(start).toBeDisabled();
  await input.setInputFiles(Array.from({ length: 9 }, (_, i) => ({ ...note, name: i + '.txt' })));
  await expect(page.getByText(/最多 8 份/)).toBeVisible();
  await expect(start).toBeDisabled();
  await input.setInputFiles({ ...note, name: '不支持.exe' });
  await expect(page.getByText(/不支持/)).toBeVisible();
  await expect(start).toBeDisabled();
  await input.setInputFiles([note, photo]);
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByRole('button', { name: '重试上次提交' })).toBeEnabled();
  expect(posts).toHaveLength(1);
  expect(posts[0].materials.map((f) => f.name)).toEqual([note.name, photo.name]);
});

test('W1 W2 local revision drop keeps the right bytes and request across a lost reply', async ({ page }) => {
  const posts = await mockLocal(page);
  const work = {
    id: 'work_local',
    title: '换书会',
    mode: 'codex',
    state: 'ready',
    updatedAt: '2026-01-01T10:00:00Z',
    archivedAt: null,
    latestRunId: 'attempt_old',
  };
  const current = {
    id: work.latestRunId,
    instruction: work.title,
    state: work.state,
    createdAt: work.updatedAt,
    finishedAt: work.updatedAt,
  };
  const detail = {
    work,
    current,
    history: [current],
    result: { summary: '原稿', outputs: [] },
    progress: [],
    packageHash: 'a'.repeat(64),
    notice: null,
    actions: ['revise'],
  };
  await page.route('**/api/works', (route) =>
    route.fulfill({ json: { works: [work], activeWorkId: work.id, busy: true, examples: [] } }),
  );
  await page.route('**/api/works/work_local', (route) => route.fulfill({ json: detail }));
  await page.goto(new URL('/?work=' + work.id, page.url()).href);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('继续修改').click();
  const field = page.locator('#revision');
  await field.fill('按新的预算调整');
  const transfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['不得超过五百元'], '预算.md', { type: 'text/markdown' }));
    return transfer;
  });
  await field.dispatchEvent('drop', { dataTransfer: transfer });
  await expect(button('移除 预算.md')).toBeVisible();
  await button('收起').click();
  await button('继续修改').click();
  await expect(button('移除 预算.md')).toBeVisible();
  await field.press('Control+Enter');
  await expect(button('重试上次提交')).toBeEnabled();
  expect(posts[0].materials).toEqual([
    { name: note.name, mimeType: note.mimeType, base64: note.buffer.toString('base64') },
  ]);
  await page.reload();
  await expect(button('重试上次提交')).toBeDisabled();
  await button('继续修改').click();
  await expect(field).toHaveValue('按新的预算调整');
  await page.locator('input[type=file]').setInputFiles({ ...note, buffer: Buffer.from('上限改为九百元') });
  await expect(button('开始修改')).toBeEnabled();
  await expect(button('重试上次提交')).toBeDisabled();
  await button('移除 预算.md').click();
  await page.locator('input[type=file]').setInputFiles(note);
  await button('重试上次提交').click();
  await expect(button('重试上次提交')).toBeEnabled();
  expect(posts).toHaveLength(2);
  expect(posts[1]).toEqual(posts[0]);
});

test('W1 a tab that cannot persist material descriptors warns before and after reload', async ({ page }) => {
  const posts = await mockLocal(page);
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'workos:studio:materials') throw new DOMException('full', 'QuotaExceededError');
      return set.call(this, k, v);
    };
  });
  const btn = (name) => page.getByRole('button', { name, exact: true });
  await page.locator('#instruction').fill('读取预算');
  await btn('本机 Codex').click();
  await page.locator('input[type=file]').setInputFiles(note);
  await expect(page.getByText(/此标签页无法保存/)).toBeVisible();
  await expect(btn('开始工作')).toBeEnabled();
  await page.reload();
  await btn('本机 Codex').click();
  await expect(page.locator('#instruction')).toHaveValue('读取预算');
  await expect(btn('开始工作')).toBeDisabled();
  await expect(page.getByText(/请重新选择/)).toBeVisible();
  await btn('移除 预算.md').click();
  await expect(btn('开始工作')).toBeEnabled();
  expect(posts).toHaveLength(0);
});

test('W2 replaying a prior upload does not discard an identical file selected for the next draft', async ({
  page,
}) => {
  const posts = await mockLocal(page);
  const original = {
    id: 'attempt_old',
    instruction: '写通知',
    state: 'ready',
    createdAt: '2026-01-01T00:00:00Z',
  };
  const revised = { ...original, id: 'attempt_new', instruction: '写明预算' };
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.route(/\/api\/works(?:[/?].*)?$/, async (route) => {
    const current = posts.length ? revised : original;
    const work = {
      id: 'work_local',
      mode: 'codex',
      state: 'ready',
      title: original.instruction,
      latestRunId: current.id,
      updatedAt: original.createdAt,
      archivedAt: null,
    };
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      if (posts.length === 1) return route.abort('connectionreset');
    }
    const detail = {
      work,
      current,
      history: current === original ? [current] : [{ ...original, state: 'retained' }, current],
      result: { summary: '草稿', outputs: [] },
      actions: ['revise'],
      packageHash: 'a'.repeat(64),
      notice: null,
      progress: [],
    };
    return route.fulfill({
      json: route.request().url().endsWith('/works')
        ? { works: [work], busy: true, activeWorkId: work.id, examples: [] }
        : detail,
    });
  });
  await page.goto(new URL('/?work=work_local', page.url()).href);
  async function edit(text) {
    await button('继续修改').click();
    await page.locator('#revision').fill(text);
    await page.locator('input[type=file]').setInputFiles(note);
    await expect(button('移除 预算.md')).toBeVisible();
  }
  await edit(revised.instruction);
  await button('开始修改').click();
  const retry = button('核对原提交');
  await expect(retry).toBeVisible();
  await page.reload();
  await expect(retry).toBeDisabled();
  await edit('新稿仍要用这份材料');
  await retry.click();
  await expect(retry).toHaveCount(0);
  expect(posts).toHaveLength(2);
  expect(posts[1]).toEqual(posts[0]);
  await expect(page.locator('#revision')).toHaveValue('新稿仍要用这份材料');
  await expect(button('移除 预算.md')).toBeVisible();
});

for (const suffix of ['', ' 精简一点']) {
  test('retry of plain text keeps a newly selected sample with identical text' + suffix, async ({ page }) => {
    const sample = page.locator('.example-grid button').first();
    const input = page.locator('#instruction');
    const { examples } = await (await page.request.get(new URL('/api/works', page.url()).href)).json();
    const instruction = examples[0].instruction + suffix;
    const posts = [];
    await page.route('**/api/works', (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      posts.push(route.request().postDataJSON());
      return posts.length === 1 ? route.abort() : route.continue();
    });
    await input.fill(instruction);
    await input.press('Control+Enter');
    const retry = page.getByRole('button', { name: '重试上次提交' });
    await expect(retry).toBeVisible();
    await input.fill('');
    await sample.click();
    if (suffix) await input.fill(instruction);
    await retry.click();
    await expect(page.getByRole('button', { name: '确认演示' })).toBeVisible({ timeout: 15000 });
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(posts[0]);
    expect(posts[0]).not.toHaveProperty('exampleId');
    await page.getByRole('link', { name: '新工作', exact: true }).click();
    await expect(input).toHaveValue(instruction);
    await expect(input).toHaveAccessibleDescription(suffix ? /演示将按/ : /预设成果/);
  });
}
