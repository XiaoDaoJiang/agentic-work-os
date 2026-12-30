import { chooseFolder } from './choose-folder.mjs';
import { test as base, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '../../apps/server/dist/app.js';

const test = base.extend({
  page: async ({ page }, runTest) => {
    const dir = mkdtempSync(join(tmpdir(), 'workos-find-'));
    const app = await createApplication({
      databasePath: join(dir, 'work.sqlite'),
      port: 0,
      intervalMs: 15,
      staticDir: resolve('apps/web/dist'),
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

test('find combines original words with one revision and opens its latest matching version', async ({
  page,
}) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog', { name: '查找工作' });
  const query = dialog.getByRole('searchbox');
  const row = dialog.getByRole('row');
  await page.locator('#instruction').fill('安排社区放映会');
  await button('开始演示').click();
  for (const text of ['雨天留在室内，预算 527 元', '雨天改期，签到用表格', '只要一句邀请语']) {
    await button('继续修改').click();
    await page.locator('#revision').fill(text);
    await button('开始修改（演示）').click();
    await expect(button('确认演示')).toBeEnabled();
  }
  const latest = page.url();
  await page.keyboard.press('Control+k');
  const search = async (q) => {
    const response = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === q);
    await query.fill(q);
    return (await response).json();
  };
  await search('527 表格');
  await expect(dialog.getByText('没有匹配的工作')).toBeVisible();
  const { revisions } = await search('社区 雨天');
  expect(Object.values(revisions)).toEqual([[{ runId: expect.any(String), version: 3, words: ['雨天'] }]]);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('第 3 次');
  await expect(row).toContainText('历史版本');
  await row.getByRole('link').click();
  await expect(page.getByRole('main')).toContainText('雨天改期，签到用表格');
  await expect(button('继续修改')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await search('527');
  await expect(row).toContainText('第 2 次');
  await expect(row).toContainText('历史版本');
  await query.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(dialog).toBeVisible();
  await query.press('Enter');
  await expect(page.getByRole('main')).toContainText('雨天留在室内，预算 527 元');
  await expect(button('确认演示')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await search('邀请语');
  await expect(row).toContainText('第 4 次');
  await expect(row).not.toContainText('历史版本');
  await expect(row).toContainText('未确认');
  await search('放映会');
  await expect(row).not.toContainText('第 2 次');
  await query.press('Enter');
  await expect(page).toHaveURL(latest);
});

test('an obsolete history lookup cannot replace the current result or choose its version', async ({
  page,
}) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.locator('#instruction').fill('市集摊位安排');
  await button('开始演示').click();
  await button('继续修改').click();
  await page.locator('#revision').fill('晚间备选地点');
  await button('开始修改（演示）').click();
  await expect(button('确认演示')).toBeEnabled();
  const delayed = Promise.withResolvers();
  const done = Promise.withResolvers();
  await page.route('**/api/work-goals?*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('q') !== '晚间') return route.continue();
    const response = await route.fetch();
    await delayed.promise;
    await route.fulfill({ response });
    done.resolve();
  });
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: '查找工作' });
  const query = dialog.getByRole('searchbox');
  const started = page.waitForRequest((r) => new URL(r.url()).searchParams.get('q') === '晚间');
  await query.fill('晚间');
  await started;
  await query.fill('未知词');
  await expect(dialog.getByText('没有匹配的工作')).toBeVisible();
  delayed.resolve();
  await done.promise;
  await expect(dialog.getByRole('row')).toHaveCount(0);
  await query.press('Enter');
  await expect(dialog).toBeVisible();
});

test('reopening search with the same words waits for the newest matching attempt', async ({ page }) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog', { name: '查找工作' });
  const query = dialog.getByRole('searchbox');
  const row = dialog.getByRole('row');
  async function revise(text) {
    await button('继续修改').click();
    await page.locator('#revision').fill(text);
    await button('开始修改（演示）').click();
    await expect(button('确认演示')).toBeEnabled();
  }
  await page.locator('#instruction').fill('社区活动');
  await button('开始演示').click();
  await revise('预算 527 元');
  await page.keyboard.press('Control+k');
  await query.fill('527');
  await expect(row).toContainText('第 2 次的要求');
  await query.press('Escape');
  await revise('午餐 527 元');
  const pending = Promise.withResolvers();
  await page.route('**/api/work-goals?*', (route) => pending.resolve(route), { times: 1 });
  await page.keyboard.press('Control+k');
  await query.fill('527');
  const request = await pending.promise;
  try {
    await query.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(row).toHaveCount(0);
  } finally {
    await request.continue();
  }
  await expect(row).toContainText('第 3 次的要求');
  await dialog.getByRole('button', { name: '需处理' }).click();
  await expect(row).toContainText('第 3 次的要求');
  await query.press('Enter');
  await expect(page.getByRole('link', { name: '查看最新版本' })).toHaveCount(0);
  await expect(page.getByRole('main')).toContainText('午餐 527 元');
});

test('back from a project draft retains the exact older attempt or the archive', async ({ page }) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const link = (name) => page.getByRole('link', { name, exact: true });
  await page.setViewportSize({ width: 320, height: 684 });
  await page.getByRole('textbox', { name: '你想完成什么？' }).fill('策划亲子活动');
  await button('开始演示').click();
  await button('继续修改').click();
  await page.getByRole('textbox', { name: '这次想改什么？' }).fill('补充雨天备选');
  await button('开始修改（演示）').click();
  await expect(page.getByRole('link', { name: /第 2 次/ })).toBeVisible();
  await expect(button('确认演示')).toBeEnabled();
  await page.getByRole('link', { name: /第 1 次/ }).click();
  await expect(link('查看最新版本')).toBeVisible();
  const earlier = page.url();
  await link('新工作').click();
  await chooseFolder(page, 'C:/fixture/a');
  await expect(page.getByLabel('执行位置')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.reload();
  await page.goBack();
  await expect(page).toHaveURL(earlier);
  await expect(link('查看最新版本')).toBeVisible();
  await expect(button('确认演示')).toHaveCount(0);
  await link('已归档').click();
  await link('新工作').click();
  await expect(page.getByLabel('执行位置')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: '已归档' })).toBeVisible();
});

test('quick find opens archived work by title and status without reading every result', async ({
  page,
}, info) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const home = page.getByRole('link', { name: '新工作', exact: true });
  const input = page.getByRole('textbox', { name: '你想完成什么？' });
  const saved = '为社区读书会准备周末活动。给每位来宾设计一张小卡片并在背面印上暗号 Moonbeam。';
  await input.fill(saved);
  await button('开始演示').click();
  await button('确认演示').click();
  await button('归档').click();
  await expect(button('移出归档')).toBeEnabled();
  const archived = page.url();
  await home.click();
  await input.fill('准备社区春季郊游');
  await button('开始演示').click();
  await expect(button('确认演示')).toBeEnabled();
  await home.click();
  await input.fill('保留尚未提交的文字');
  const details = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/works/')) details.push(request.method());
  });
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: '查找工作' });
  const query = dialog.getByRole('searchbox');
  await expect(query).toBeFocused();
  await expect(dialog.getByRole('link')).toHaveCount(2);
  await query.fill('没有这个关键词');
  await expect(dialog.getByText('没有匹配的工作')).toBeVisible();
  await query.press('Enter');
  await expect(dialog).toBeVisible();
  await query.fill('已归档   MOONBEAM');
  await expect(dialog.getByRole('link')).toHaveCount(1);
  await expect(dialog.getByRole('link')).toContainText('Moonbeam');
  await page.screenshot({ path: info.outputPath('desktop-search.png') });
  await query.press('ArrowDown');
  await expect(query).toBeFocused();
  await expect(query).toHaveAttribute('aria-activedescendant', /.+/);
  expect(details).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(archived);
  await expect(button('移出归档')).toBeEnabled();
  await page.goBack();
  await expect(input).toHaveValue('保留尚未提交的文字');
  await page.setViewportSize({ width: 320, height: 684 });
  await button('工作记录').click();
  await expect(query).toHaveValue('');
  await query.fill('郊游');
  await expect(dialog.getByRole('link')).toHaveCount(1);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('mobile-search.png') });
  await query.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button('工作记录')).toBeFocused();
  await button('工作记录').click();
  await query.fill('等你确认');
  await query.press('Enter');
  await expect(page.getByRole('heading', { name: '准备社区春季郊游' })).toBeVisible();
});

test('sidebar stays in creation order while search prioritizes active work and keeps the query editable', async ({
  page,
}, info) => {
  const works = Array.from({ length: 20 }, (_, i) => ({
    id: 'work-' + i,
    latestRunId: 'run-' + i,
    title: '导览手册 ' + (i + 1),
    state: i === 13 ? 'running' : i === 15 ? 'ready' : i === 17 ? 'failed' : 'accepted',
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 20 - i)).toISOString(),
    updatedAt: '2026-01-01T01:00:00Z',
    mode: 'demo',
    archivedAt: i === 19 ? '2026-01-01T02:00:00Z' : null,
  }));
  const common = '推荐展览路线。' + '沿湖观景台'.repeat(8);
  works[1].title = common + 'Cafe\u0301 东馆 👩‍💻';
  works[2].title = common + 'Cafe\u0301 西馆 👩‍💻';
  works[3].title = works[4].title = '重复会议记录';
  works[3].distinction = '同名第 2 项';
  works[4].distinction = '同名第 1 项';
  works[5].title = works[6].title = '导览计划…图片';
  works[5].distinction = '东馆游览…';
  works[6].distinction = '西馆游览…';
  await page.route('**/api/works', (route) =>
    route.fulfill({ json: { works, examples: [], busy: true, activeWorkId: works[13].id } }),
  );
  await page.reload();
  const records = page.getByRole('navigation', { name: '工作记录' });
  for (const state of ['进行中', '未确认', '执行失败']) {
    await expect(records.getByText(state)).toBeVisible();
  }
  await expect(records.getByRole('link').first()).toContainText('导览手册 1');
  await expect(records.getByRole('link', { name: /导览手册 16/ })).toContainText('未确认');
  await expect(records.getByRole('link', { name: /东馆 👩‍💻/ })).toBeInViewport();
  await expect(records.getByRole('link', { name: /西馆 👩‍💻/ })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('priority.png') });
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  const query = dialog.getByRole('searchbox');
  const results = dialog.getByRole('link');
  await expect(results.first()).toContainText('进行中');
  await query.fill('Café 东馆');
  await expect(results).toHaveCount(1);
  await query.fill('重复会议记录');
  await expect(results).toHaveText([/同名第 2 项/, /同名第 1 项/]);
  await query.fill('导览计划 东馆');
  await expect(results).toHaveCount(1);
  await expect(results).toContainText('东馆');
  await query.fill('导览手册');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('xyz');
  await page.keyboard.press('Enter');
  await expect(query).toHaveValue('导览手册xyz');
  await expect(results).toHaveCount(0);
  await expect(query).not.toHaveAttribute('aria-activedescendant');
  await dialog.getByRole('button', { name: '清除筛选' }).click();
  await expect(results).toHaveCount(20);
  await page.setViewportSize({ width: 320, height: 684 });
  await dialog.getByRole('button', { name: '需处理' }).click();
  await expect(results).toHaveCount(2);
  await query.press('ArrowDown');
  await dialog.getByRole('button', { name: '已归档' }).click();
  await expect(results).toHaveCount(1);
  await expect(results).toContainText('导览手册 20');
  await expect(query).toBeFocused();
  await page.screenshot({ path: info.outputPath('phone-filter.png') });
  await query.press('Escape');
  await expect(dialog).toBeHidden();
});

test('similar titles can be opened by their ending and stay marked after switching', async ({ page }) => {
  const home = page.getByRole('link', { name: '新工作', exact: true });
  const prefix = '设计导览手册'.repeat(15);
  const saved = [];
  for (const area of ['北区', '南区']) {
    await page.getByRole('textbox', { name: '你想完成什么？' }).fill(prefix + area);
    await page.getByRole('button', { name: '开始演示', exact: true }).click();
    await expect(page.getByRole('button', { name: '确认演示' })).toBeEnabled();
    saved.push(page.url());
    await home.click();
  }
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  const query = dialog.getByRole('searchbox');
  await query.fill('北区');
  await expect(dialog.getByRole('link')).toHaveCount(1);
  await query.fill('设计');
  await query.press('ArrowDown');
  await query.press('ArrowDown');
  await query.press('ArrowUp');
  await query.press('Enter');
  await expect(page).toHaveURL(saved[1]);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('南区');
  await page.getByRole('link', { name: /北区/ }).click();
  await expect(page).toHaveURL(saved[0]);
  await expect(page.locator('.record-item[aria-current]')).toContainText('北区');
  await page.setViewportSize({ width: 320, height: 684 });
  await page.getByRole('button', { name: '工作记录' }).click();
  await expect(dialog.locator('a[aria-current]')).toContainText('北区');
});

test('trying a sample never forces the user to retype a custom draft', async ({ page }) => {
  const input = page.getByRole('textbox', { name: '你想完成什么？' });
  const draft = '请保留这份计划，稍后继续写。';
  await input.fill(draft);
  await page.getByRole('button', { name: /海边换书会海报/ }).click();
  await expect(input).not.toHaveValue(draft);
  await page.getByRole('button', { name: /脚本汇总水果数量/ }).click();
  await input.fill('改成适合全班同学用的示例');
  await expect(input).toHaveAccessibleDescription(/行动卡/);
  await page.reload();
  await expect(page.getByRole('button', { name: '恢复原文' })).toBeVisible();
  await page.getByRole('button', { name: '恢复原文' }).click();
  await expect(input).toHaveValue(draft);
  await expect(input).toBeFocused();
  await expect(page.getByRole('button', { name: '恢复原文' })).toHaveCount(0);
  await expect(input).toHaveAccessibleDescription(/行动卡/);
});

test('a pending revision is only retried on the latest result, never from an older version', async ({
  page,
}) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const revision = page.getByRole('textbox', { name: '这次想改什么？' });
  await page.getByRole('textbox', { name: '你想完成什么？' }).fill('给同学们设计一张邀请卡');
  await button('开始演示').click();
  await button('继续修改').click();
  await revision.fill('时间写在第一行');
  await button('开始修改（演示）').click();
  await expect(page.getByRole('link', { name: /第 2 次/ })).toBeVisible();
  await button('继续修改').click();
  await revision.fill('加一个雨天备选方案');
  const requests = [];
  await page.route('**/api/works/*/revise', async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) return route.abort();
    return route.continue();
  });
  await button('开始修改（演示）').click();
  const retry = button('重试上次提交');
  await expect(retry).toBeEnabled();
  await page.getByRole('link', { name: /第 1 次/ }).click();
  const latest = page.getByRole('link', { name: '查看最新版本' });
  await expect(latest).toBeVisible();
  await expect(retry).toHaveCount(0);
  await page.reload();
  await expect(latest).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(requests.length).toBe(1);
  await latest.click();
  await retry.click();
  await expect(page.getByRole('link', { name: /第 3 次/ })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
});

for (const width of [1280, 1440]) {
  test('archived middle-word search and reuse a result in a separate draft at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const input = page.locator('#instruction');
    const long = '活动方案'.repeat(30) + '目标中段的Cafe\u0301' + '雨天安排'.repeat(16);
    await input.fill(long);
    await button('开始演示').click();
    await button('归档').click();
    await expect(button('移出归档')).toBeVisible();
    const origin = page.url();
    const summary = await page.locator('.result-body').innerText();
    await page.getByRole('link', { name: '新工作', exact: true }).click();
    const previous = '这是一份未发送的草稿';
    await input.fill(previous);
    const posts = [];
    const detailReads = [];
    page.on('request', (req) => {
      const { pathname } = new URL(req.url());
      if (req.method() === 'POST') posts.push(pathname);
      if (req.method() === 'GET' && pathname.startsWith('/api/works/')) detailReads.push(pathname);
    });
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog', { name: '查找工作' });
    const search = dialog.getByRole('searchbox');
    await search.fill('已归档 CAFÉ 目标中段');
    await expect(dialog.getByRole('link')).toHaveCount(1);
    expect(detailReads).toEqual([]);
    await search.press('Enter');
    await expect(page).toHaveURL(origin);
    await button('引用到新工作').click();
    await expect(input).toHaveValue(previous);
    const material = page.getByRole('group', { name: '选用的文字材料' });
    await expect(material).toContainText('第 1 次');
    const original = material.getByRole('link', { name: '查看原稿' });
    await expect(original).toBeVisible();
    await expect(original).not.toHaveAttribute('href', /work=/);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatch(/\/download$/);
    await page.reload();
    await expect(input).toHaveValue(previous);
    await expect(material).toContainText('第 1 次');
    await button('开始演示').click();
    await expect(button('确认演示')).toBeVisible();
    await expect(page.getByRole('group', { name: '本次文字材料' })).toContainText('尚未提供');
    expect(page.url()).not.toBe(origin);
    await page.goto(origin);
    await expect(button('移出归档')).toBeVisible();
    expect(await page.locator('.result-body').innerText()).toBe(summary);
  });
}

test('quote prices stay legible in search, draft and reopened demo at 1366', async ({ page }, info) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = page.locator('#instruction');
  const prefix =
    '社区读书会春季活动报价单，礼品采购，数量十二箱，请确认报价总额及运费是否计入总额后再安排付款。';
  const quotes = ['小桥供应社报价 3600 元，含运费', '松果供应社报价 3200 元，不含运费'];
  for (const quote of quotes) {
    await input.fill(prefix + '\n' + quote + '。\n本报价仅用于本次采购预算初审。');
    await button('开始演示').click();
    await expect(button('确认演示')).toBeEnabled();
    await page.getByRole('link', { name: '新工作', exact: true }).click();
  }
  const records = page.getByRole('navigation', { name: '工作记录' });
  for (const quote of quotes) await expect(records.getByText(quote, { exact: true })).toBeVisible();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: '查找工作' });
  const search = dialog.getByRole('searchbox');
  await expect(dialog.getByRole('link')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('find.png') });
  for (const quote of quotes) await expect(dialog.getByRole('link').filter({ hasText: quote })).toBeVisible();
  await search.fill('松果');
  await expect(dialog.getByRole('link')).toHaveCount(1);
  await search.press('Enter');
  const reuse = button('引用到新工作');
  await expect(reuse).toBeEnabled();
  await expect(page.locator('h1')).toContainText(quotes[1]);
  await reuse.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('reuse.png') });
  const note = reuse.locator('..').locator('span');
  await expect(note).toHaveText('只加入草稿，不会发送');
  expect(await note.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await reuse.press('Enter');
  await expect(input).toBeFocused();
  const material = page.getByRole('group', { name: '选用的文字材料' });
  const original = material.getByRole('link', { name: '查看原稿' });
  await expect(original).toBeVisible();
  await expect(material).toContainText(quotes[1]);
  await input.fill('用松果的报价做预算，请列出不含运费的金额。');
  await page.screenshot({ path: info.outputPath('draft.png') });
  await button('开始演示').click();
  await expect(button('确认演示')).toBeEnabled();
  await page.reload();
  const history = page.getByRole('group', { name: '本次文字材料' });
  await expect(history.getByRole('link')).toBeVisible();
  await expect(history).toContainText(quotes[1]);
  await expect(history).toContainText('演示不会发送');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1366);
  await page.screenshot({ path: info.outputPath('reopen.png') });
  await history.getByRole('link').press('Enter');
  await expect(page.getByRole('region', { name: '成果', exact: true })).toContainText(quotes[1]);
});

test('same title and text retain the chosen work on a narrow screen, with keyboard review and removal', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = page.locator('#instruction');
  const material = page.getByRole('group', { name: '选用的文字材料' });
  const create = async () => {
    await input.fill('读书会场地报价');
    await button('开始演示').click();
    await expect(button('引用到新工作')).toBeEnabled();
    const url = page.url();
    await page.getByRole('link', { name: '新工作', exact: true }).click();
    return url;
  };
  const first = await create();
  const second = await create();
  const goal = '另计交通费 200 元';
  await input.fill(goal);
  await page.goto(second);
  const summary = await page.locator('.result-body').innerText();
  await button('引用到新工作').press('Enter');
  await expect(input).toHaveValue(goal);
  await expect(material).toContainText('同名第 2 项');
  await page.screenshot({ path: info.outputPath('source.png'), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await material.getByRole('link', { name: '查看原稿' }).press('Enter');
  await expect(page).toHaveURL(new RegExp(new URL(second).searchParams.get('work')));
  expect(await page.locator('.result-body').innerText()).toBe(summary);
  await page.goto(first);
  await button('引用到新工作').click();
  await expect(page.getByRole('alert')).toContainText('已有');
  await page.getByRole('link', { name: '新工作', exact: true }).click();
  await expect(material).toContainText('同名第 2 项');
  await button('移除').press('Enter');
  await expect(input).toHaveValue(goal);
  await expect(material).toHaveCount(0);
  await input.fill(goal.padEnd(4000, '长'));
  await page.goto(first);
  await button('引用到新工作').click();
  await expect(material).toContainText('同名第 1 项');
  const download = page.waitForResponse('**/download');
  await button('转为普通文字').press('Enter');
  const original = (await (await download).json()).summary;
  await expect(material).toHaveCount(0);
  await expect(input).toHaveValue(goal.padEnd(4000, '长') + '\n\n' + original);
  await expect(button('开始演示')).toBeDisabled();
});

test('reuse the selected file only after a fresh authorized download, keep unsent work if refused', async ({
  page,
}) => {
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: /海边换书会海报/ }).click();
  await button('开始演示').click();
  await expect(button('确认演示')).toBeVisible();
  const source = page.url();
  let denied = true;
  await page.route('**/download', (route) =>
    denied
      ? route.fulfill({ status: 409, json: { code: 'WORK_ACTION_UNAVAILABLE', message: '本版成果不可用' } })
      : route.continue(),
  );
  await button('引用到新工作').click({ timeout: 5000 });
  await expect(page.getByText('本版成果不可用')).toBeVisible();
  await expect(page).toHaveURL(source);
  denied = false;
  await button('引用到新工作').click();
  await expect(page.locator('#instruction')).toHaveValue(/第 1 次.*\.svg/);
  await expect(page.getByRole('button', { name: /移除.*\.svg/ })).toBeVisible();
  await expect(button('开始演示')).toBeDisabled();
});
