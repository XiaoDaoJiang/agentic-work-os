import { chooseFolder } from './choose-folder.mjs';
import { test, expect } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '../../apps/server/dist/app.js';

async function studio(intervalMs = 35) {
  const dir = mkdtempSync(join(tmpdir(), 'workos-examples-'));
  const app = await createApplication({
    port: 0,
    databasePath: join(dir, 'examples.sqlite'),
    intervalMs,
    staticDir: resolve('apps/web/dist'),
  });
  return {
    origin: app.origin,
    async close() {
      await app.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

test('each of the eight examples can be opened, reviewed and saved from the actual home', async ({
  page,
}, info) => {
  test.setTimeout(90000);
  const server = await studio();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const shot = (name) => page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true });
  const fit = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  try {
    const { examples } = await (await page.request.get(server.origin + '/api/works')).json();
    expect(examples.map((e) => e.category)).toEqual([
      '写作',
      '旅行',
      '艺术',
      '编程',
      '研究',
      '日常',
      '创意',
      '综合',
    ]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(server.origin);
    await expect(page.getByRole('button', { name: new RegExp(examples[0].title) })).toBeVisible();
    await shot('home');
    const summaries = new Set();
    for (const example of examples) {
      await page.getByRole('button', { name: new RegExp(example.title) }).click();
      await expect(page.getByRole('textbox', { name: '你想完成什么？' })).toHaveValue(example.instruction);
      await button('开始演示').click();
      await expect(page.getByRole('heading', { name: example.title })).toBeVisible();
      await expect(button('确认演示')).toBeEnabled({ timeout: 10000 });
      await expect(page.getByRole('heading', { name: '工作进展' })).toBeVisible();
      if (example.category === '艺术') {
        const art = button('seaside-book-swap.svg');
        await expect(art).toHaveAttribute('aria-pressed', 'true');
        const poster = page.getByRole('img', { name: 'seaside-book-swap.svg' });
        await expect.poll(() => poster.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
        await expect(button('复制总结')).toBeVisible();
        await expect(button('确认演示')).toBeInViewport({ ratio: 1 });
        await shot('poster');
        await page.setViewportSize({ width: 375, height: 812 });
        await fit();
        await expect(poster).toBeInViewport({ ratio: 1 });
        await expect(button('继续修改')).toBeInViewport({ ratio: 1 });
        await shot('poster-mobile');
        await page.setViewportSize({ width: 320, height: 684 });
        await fit();
        await expect(poster).toBeInViewport({ ratio: 1 });
        await expect(button('确认演示')).toBeInViewport({ ratio: 1 });
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      if (example.category === '编程') {
        await button('fruit-totals.mjs').click();
        await expect(page.locator('pre code')).toContainText('const orders');
      }
      await button('确认演示').click();
      await expect(page.getByText('演示已确认', { exact: true }).last()).toBeVisible();
      await button('下载').click();
      const downloaded = page.waitForEvent('download');
      await button('完整结果（JSON）').click();
      const item = JSON.parse(readFileSync(await (await downloaded).path(), 'utf8'));
      expect(item.summary).toContain('演示');
      expect(Array.isArray(item.outputs)).toBe(true);
      summaries.add(item.summary);
      await fit();
      await page.getByRole('navigation', { name: '工作分类' }).getByRole('link', { name: '新工作' }).click();
    }
    expect(summaries.size).toBe(8);
    await page.setViewportSize({ width: 375, height: 812 });
    await fit();
    await shot('home-mobile');
    expect(errors).toEqual([]);
  } finally {
    await page.close();
    await server.close();
  }
});

test('adding a project keeps the goal and tucks optional checks away on narrow screens', async ({
  page,
}) => {
  const service = await studio();
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(service.origin);
    const mark = page.locator('.brand-mark');
    const home = await mark.evaluate((element) => getComputedStyle(element).backgroundColor);
    await chooseFolder(page, 'C:/fixture/a');
    await expect(page.getByRole('heading', { name: '你想完成什么？', level: 1 })).toBeVisible();
    await expect(mark).toHaveCSS('background-color', home);
    await expect(page.getByLabel('执行位置')).toBeInViewport();
    await expect(page.getByLabel('仓库筛选')).toHaveCount(0);
    await page.getByLabel('执行位置').selectOption('worktree');
    await expect(page.getByText('能力范围')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  } finally {
    await page.close();
    await service.close();
  }
});

test('a project draft can go back to an active work that occupies the execution slot', async ({
  page,
}) => {
  const service = await studio(5000);
  try {
    await page.goto(service.origin);
    await page.getByRole('textbox', { name: '你想完成什么？' }).fill('写一封邀请');
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('button', { name: '停止工作' })).toBeEnabled();
    await page.getByRole('link', { name: '新工作', exact:true }).click();
    await chooseFolder(page, 'C:/fixture/a');

    await page.getByLabel('你想完成什么？').fill('测试');
    await expect(page.getByRole('button', { name: '开始演示' })).toBeDisabled();
    await page.getByRole('link', { name: '查看当前工作' }).click({ timeout: 5000 });
    await expect(page.getByRole('heading', { name: '写一封邀请' })).toBeVisible();
    await page.getByRole('button', { name: '停止工作' }).click();
  } finally {
    await page.close();
    await service.close();
  }
});

test('stopping retains the work when a project is attached to another draft', async ({
  page,
}) => {
  const server = await studio(2500);
  try {
    await page.goto(server.origin);
    await page.getByRole('textbox', { name: '你想完成什么？' }).fill('做一张活动卡');
    await page.getByRole('button', { name: '开始演示' }).click();
    await page.getByRole('button', { name: '停止工作' }).click();
    await expect(page.getByText('已停止', { exact: true }).last()).toBeVisible();
    await expect(page.getByRole('button', { name: '继续修改' })).toBeEnabled();
    await page.getByRole('link', { name: '新工作', exact:true }).click();
    await chooseFolder(page, 'C:/fixture/a');
    await page.getByLabel('执行位置').selectOption('worktree');
    await expect(page.getByRole('button', { name: '保存草稿', exact:true })).toBeVisible();
    await expect(page.getByRole('link', { name: '做一张活动卡' })).toBeVisible();
  } finally {
    await page.close();
    await server.close();
  }
});

test('a draft survives looking at the archive and the two execution choices are explicit', async ({
  page,
}) => {
  const server = await studio();
  try {
    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto(server.origin);
    await expect(page.getByRole('button', { name: '演示', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('button', { name: '本机 Codex', exact: true })).toBeDisabled();
    const input = page.getByRole('textbox', { name: '你想完成什么？' });
    await input.fill('写一个森林里的故事');
    await page.getByRole('link', { name: '已归档', exact: true }).click();
    await page.goBack();
    await expect(input).toHaveValue('写一个森林里的故事');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('button', { name: '确认演示' })).toBeEnabled();
    await page.getByRole('navigation', { name: '工作分类' }).getByRole('link', { name: '新工作' }).click();
    await expect(input).toHaveValue('');
  } finally {
    await page.close();
    await server.close();
  }
});

test('finished work is not repeatedly transferred while idle and its text can be copied', async ({
  page,
}) => {
  const server = await studio();
  const requests = [];
  page.on('request', (request) => {
    if (request.method() === 'GET') requests.push(new URL(request.url()).pathname);
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    });
  });
  try {
    await page.goto(server.origin);
    await page.getByRole('button', { name: /回家/ }).click();
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('button', { name: '确认演示' })).toBeEnabled();
    requests.length = 0;
    await expect
      .poll(() => requests.filter((path) => path === '/api/works').length, { timeout: 8000 })
      .toBeGreaterThan(0);
    expect(requests.filter((path) => path.startsWith('/api/works/'))).toHaveLength(0);
    await page.getByRole('button', { name: '复制正文' }).click();
    await expect.poll(() => page.evaluate(() => window.copied)).toContain('回家');
    await expect(page.getByText('已复制正文。')).toBeVisible();
  } finally {
    await page.close();
    await server.close();
  }
});

test('long requests use a short heading and retain the complete request', async ({ page }) => {
  const server = await studio();
  try {
    const title = '为读书会准备周六计划';
    const original = title + '。请把上午、下午和傍晚的安排分开写，保留两段自由交流的时间。'.repeat(5);
    await page.goto(server.origin);
    await page.getByRole('textbox', { name: '你想完成什么？' }).fill(original);
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page.locator('main header').getByText(title, { exact: true })).toBeVisible();
    const records = page.getByRole('navigation', { name: '工作记录' });
    await expect(records.getByText(title, { exact: true })).toBeVisible();
    await page.getByText('工作要求', { exact: true }).click();
    await expect(page.getByText(original, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '确认演示', exact: true }).click();
    await page.getByRole('button', { name: '归档', exact: true }).click();
    await expect(page.getByRole('button', { name: '移出归档' })).toBeEnabled();
    await page.getByRole('link', { name: '已归档', exact: true }).click();
    await expect(page.getByRole('main').getByText(title, { exact: true })).toBeVisible();
  } finally {
    await page.close();
    await server.close();
  }
});

test('a compact phone displays a revision as a table with readable headers', async ({ page }) => {
  const server = await studio();
  try {
    await page.setViewportSize({ width: 320, height: 684 });
    await page.goto(server.origin);
    await page.getByRole('button', { name: /安排一个不赶路/ }).click();
    await page.getByRole('button', { name: '开始演示' }).click();
    await page.getByRole('button', { name: '继续修改' }).click();
    await page.getByRole('textbox', { name: '这次想改什么？' }).fill('改成表格');
    await page.getByRole('button', { name: '开始修改（演示）' }).click();
    const header = page.getByRole('columnheader', { name: '要点' });
    await expect(header).toBeVisible();
    expect(await header.evaluate((th) => th.getBoundingClientRect().width)).toBeGreaterThanOrEqual(50);
    await page.getByText('与上一版成果对照', { exact: true }).click();
    const comparison = page.getByRole('region', { name: '成果对照' });
    await expect(comparison.getByRole('columnheader', { name: '要点' })).toBeVisible();
    await expect(comparison).not.toContainText('| ---');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await page.close();
    await server.close();
  }
});

test('a failed edit stays visible and can be retried with the keyboard on a phone', async ({ page }) => {
  const server = await studio();
  const button = (name) => page.getByRole('button', { name, exact: true });
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(server.origin);
    await page.getByRole('button', { name: /海边换书会海报/ }).click();
    await page.getByRole('textbox').press('Control+Enter');
    await button('继续修改').click();
    const input = page.getByRole('textbox', { name: '这次想改什么？' });
    await expect(input).toBeFocused();
    await input.fill('改成表格');
    await page.route('**/revise', (route) => route.abort('failed'), { times: 1 });
    const retry = button('开始修改（演示）');
    await retry.click();
    await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 });
    await expect(input).toHaveValue('改成表格');
    await expect(retry).toBeFocused();
    await input.press('Escape');
    await expect(button('继续修改')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('改成表格');
    await page.setViewportSize({ width: 320, height: 684 });
    await input.press('Control+Enter');
    await expect(page.getByRole('columnheader', { name: '要点' })).toBeVisible();
    await expect(page.getByText('改成表格', { exact: true })).toBeInViewport();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(button('确认演示')).toBeInViewport({ ratio: 1 });
    await page.getByRole('link', { name: /第 1 次/ }).click();
    await expect(page.getByRole('link', { name: '查看最新版本' })).toBeInViewport();
    await expect(button('确认演示')).toHaveCount(0);
    await page.getByRole('link', { name: '查看最新版本' }).click();
    await button('确认演示').click();
    await expect(page.getByRole('main').getByText('演示已确认', { exact: true }).first()).toBeInViewport();
    await button('归档').click();
    await expect(page.getByRole('main')).toBeFocused();
    await expect(page.getByRole('main').getByText('已归档', { exact: true }).last()).toBeInViewport();
  } finally {
    await page.close();
    await server.close();
  }
});

test('an appended demo request updates the sample and preserves the original goal', async ({ page }) => {
  const server = await studio();
  try {
    await page.goto(server.origin);
    await page.locator('.example-grid button').first().click();
    const input = page.locator('#instruction');
    const goal = (await input.inputValue()) + ' 精简一点。';
    await input.fill(goal);
    await expect(input).toHaveAccessibleDescription(/精简一点/);
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('button', { name: 'book-swap-invitation.md' })).toBeVisible();
    await expect(page.locator('.result-body')).not.toContainText('行动卡');
    await expect(page.locator('.request-panel').first()).toContainText(goal);
  } finally {
    await server.close();
  }
});

test('edited sample stays editable and unavailable Codex explains how to recheck without submitting', async ({
  page,
}) => {
  const server = await studio();
  const posts = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') posts.push(request.url());
  });
  try {
    let checks = 0;
    await page.route('**/api/session', async (route) => {
      checks++;
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({
        response,
        json: { ...data, real_execution: true, accept: checks > 2, accepted_delivery: checks > 2 },
      });
    });
    await page.goto(server.origin);
    await page.locator('.example-grid button').first().click();
    const input = page.locator('#instruction');
    const sample = await input.inputValue();
    await input.fill(sample + '加一句玩笑。');
    await expect(page.getByRole('button', { name: '恢复示例' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: '恢复示例' })).toBeVisible();
    await page.getByText('为什么用不了本机 Codex？', { exact: true }).click();
    await expect(page.getByText(/执行可用，交付检查未通过/)).toBeVisible();
    await page.getByRole('button', { name: '重新检查' }).click();
    await expect(page.getByRole('button', { name: '本机 Codex', exact: true })).toBeEnabled();
    await expect(input).toHaveValue(sample + '加一句玩笑。');
    await expect(page.getByRole('button', { name: '演示', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: '恢复示例' }).click();
    await expect(input).toHaveValue(sample);
    await page.getByRole('button', { name: '恢复原文' }).click();
    await expect(input).toHaveValue(sample + '加一句玩笑。');
    await page.getByRole('button', { name: '本机 Codex', exact: true }).click();
    const start = page.getByRole('button', {name:'开始工作'});
    await expect(start).toBeEnabled();
    await page.getByLabel('必须禁止原生子助手').check();
    await expect(start).toBeDisabled();
    await expect(page.getByText('当前执行方式无法保证该限制，不能启动。')).toBeVisible();
    await input.press('Control+Enter');
    await expect(input).toHaveValue(sample + '加一句玩笑。');
    expect(posts).toEqual([]);
  } finally {
    await server.close();
  }
});
