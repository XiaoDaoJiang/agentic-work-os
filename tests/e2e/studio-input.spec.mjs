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

test('a matching successor can be checked using the original revision request after a lost reply', async ({
  page,
}) => {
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
  await expect(page.getByRole('alert')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('link', { name: /第 2 次/ })).toBeVisible();
  const item = page.getByRole('listitem').filter({ hasText: '列一个活动表' });
  await expect(item).toContainText('核对');
  expect(posts).toHaveLength(1);
  await button('重试上次提交').click();
  await expect(button('重试上次提交')).toHaveCount(0);
  await expect(button('确认演示')).toBeEnabled();
  expect(posts).toHaveLength(2);
  expect(posts[1]).toEqual(posts[0]);
  const data = await (
    await page.request.get(new URL('/api/works/' + created.work.id, page.url()).href)
  ).json();
  expect(data.history).toHaveLength(2);
  expect(data.current.id).toBe(created.current.id);
});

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
