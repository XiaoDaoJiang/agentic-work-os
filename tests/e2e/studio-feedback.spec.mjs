import { expect, test } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestService } from '../../tools/test-service.mjs';

const longName = '活动通知/' + 'community-book-exchange-'.repeat(3);
const nameA = longName + '甲.txt';
const nameB = longName + '乙.txt';
function file(name, text, mimeType = 'text/plain') {
  return { name, mimeType, base64: Buffer.from(text).toString('base64') };
}
const poster = file(
  '海报.svg',
  '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="80"><rect width="150" height="80" fill="teal"/></svg>',
  'image/svg+xml',
);
const result = {
  summary: '## 周末换书\n下午**两点**开始，欢迎参加。',
  outputs: [
    file(nameA, '小组甲带绘本。'),
    file(nameB, '小组乙带小说。\n请准时到场。'),
    poster,
    file('备忘.md', '## 交换须知\n\n' + '请在周六前确认。\n\n'.repeat(500)),
  ],
};
const time = '2026-12-26T05:30:00Z';
const first = {
  id: 'a1',
  instruction: '拟一份活动通知。',
  state: 'rejected',
  createdAt: time,
  finishedAt: time,
};
const latest = { ...first, id: 'a2', instruction: '补充集合时间。', state: 'ready' };
const work = {
  id: 'exchange',
  title: '换书活动',
  mode: 'demo',
  state: 'ready',
  updatedAt: time,
  archivedAt: null,
  latestRunId: latest.id,
};

async function selectText(page, locator, expected) {
  await locator.scrollIntoViewIfNeeded();
  const { left, right, y } = await locator.evaluate((element, length) => {
    const range = document.createRange();
    range.setStart(element.firstChild, 0);
    range.setEnd(element.firstChild, length);
    const { left, right, top, height } = range.getBoundingClientRect();
    return { left, right, y: top + height / 2 };
  }, expected.length);
  await page.mouse.move(left + 1, y);
  await page.mouse.down();
  await page.mouse.move(right - 1, y, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection().toString())).toBe(expected);
}

for (const [width, height] of [
  [1440, 900],
  [1280, 720],
]) {
  test(
    'quote only current result selections and files in an editable revision at ' + width,
    async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      const server = await startTestService(mkdtempSync(join(tmpdir(), 'workos-feedback-')));
      const writes = [];
      let actions = ['download', 'revise', 'accept'];
      await page.route(/\/api\/works(?:[/?].*)?$/, async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() !== 'GET') {
          writes.push(url.pathname);
          return route.abort();
        }
        if (url.pathname === '/api/works')
          return route.fulfill({ json: { works: [work], examples: [], busy: false, activeWorkId: null } });
        const current = url.searchParams.has('runId') ? first : latest;
        return route.fulfill({
          json: {
            work,
            history: [first, latest],
            current,
            progress: [],
            result,
            actions,
            notice: null,
            packageHash: null,
          },
        });
      });
      const button = (name) => page.getByRole('button', { name, exact: true });
      const body = page.locator('.result-body');
      const editor = page.getByRole('textbox', { name: '这次想改什么？' });
      const quote = button('引用选段');
      const whole = button('引用文件');
      async function capture(name) {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        if (process.env.WORKOS_FEEDBACK_SCREENSHOTS === '1')
          await page.screenshot({ path: info.outputPath(name + '.png') });
      }
      try {
        const url = server.origin + '/?work=' + work.id;
        await page.goto(url);
        await button('继续修改').press('Enter');
        const draft = '请保留原来格式。';
        await editor.fill(draft);
        await editor.press('Escape');
        await button(nameB).click();
        await selectText(page, body.locator('code'), '小组乙带小说。');
        await expect(quote).toBeEnabled();
        await capture('selected');
        await button(nameA).click();
        await expect(quote).toBeDisabled();
        await button(nameB).click();
        await expect(quote).toBeDisabled();
        await selectText(page, body.locator('code'), '小组乙带小说。');
        await quote.click();
        await expect(editor).toBeFocused();
        const fromFile = await editor.inputValue();
        expect(fromFile.startsWith(draft)).toBe(true);
        expect(fromFile).toContain('第 2 次');
        expect(fromFile).toContain(nameB);
        expect(fromFile).toContain('小组乙带小说。');
        expect(fromFile).not.toContain('请准时到场');
        await capture('file-excerpt');
        await selectText(page, body.locator('code'), '小组乙带小说。');
        await quote.click();
        await expect(editor).toHaveValue(fromFile);
        await expect(page.getByText(/已引用/)).toBeVisible();
        await button('撤回引用').press('Enter');
        await expect(editor).toHaveValue(draft);
        await whole.press('Enter');
        await expect(editor).toBeFocused();
        const fromWhole = await editor.inputValue();
        expect(fromWhole).toContain(nameB);
        expect(fromWhole).toContain('整份文件');
        expect(fromWhole).not.toContain('小组乙');
        const suffix = fromWhole.slice(draft.length).trimEnd();
        const fits = '甲'.repeat(4000 - suffix.length);
        await editor.fill(fits);
        await whole.click();
        await expect(editor).toHaveValue(fits + suffix);
        await expect(button('开始修改（演示）')).toBeEnabled();
        await button('撤回引用').click();
        await expect(editor).toHaveValue(fits);
        await editor.fill(fromWhole);
        await button(poster.name).press('Enter');
        await expect(quote).toHaveCount(0);
        await whole.press('Enter');
        const fromPoster = await editor.inputValue();
        expect(fromPoster.startsWith(fromWhole)).toBe(true);
        expect(fromPoster).toContain(poster.name);
        expect(fromPoster).not.toContain(poster.base64);
        await capture('poster');
        await button('备忘.md').click();
        await selectText(page, body.locator('h4'), '交换须知');
        await expect(quote).toBeEnabled();
        await expect(quote).toBeInViewport({ ratio: 1 });
        await capture('long-document');
        await whole.click();
        await expect(editor).toHaveValue(/整份文件 · 备忘\.md/);
        await expect(editor).not.toHaveValue(/交换须知/);
        await button('撤回引用').click();
        await expect(editor).toHaveValue(fromPoster);
        await body.focus();
        await page.keyboard.press('Control+a');
        await quote.click();
        await expect(editor).toHaveValue(fromPoster);
        await expect(page.getByText(/超过 4000/)).toBeVisible();
        await button('总结').press('Enter');
        await expect(whole).toHaveCount(0);
        await selectText(page, body.locator('strong'), '两点');
        await quote.click();
        const fromSelection = await editor.inputValue();
        expect(fromSelection).toContain('正文选段');
        expect(fromSelection).toContain('「两点」');
        expect(fromSelection).not.toContain('下午');
        await button('撤回引用').click();
        await expect(editor).toHaveValue(fromPoster);
        await body.focus();
        await page.keyboard.press('Control+a');
        await expect(quote).toBeEnabled();
        await page.keyboard.press('Tab');
        await expect(quote).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(editor).toBeFocused();
        const fromSummary = await editor.inputValue();
        expect(fromSummary.startsWith(fromPoster)).toBe(true);
        expect(fromSummary).toContain('正文选段');
        expect(fromSummary).toContain('下午两点开始');
        await page.keyboard.type(' 15:00');
        await expect(editor).toHaveValue(fromSummary + ' 15:00');
        await capture('summary');
        await editor.fill('甲'.repeat(3999));
        await button(nameA).click();
        await whole.click();
        await expect(editor).toHaveValue('甲'.repeat(3999));
        await expect(page.getByText(/超过 4000/)).toBeVisible();
        await capture('overflow');
        await editor.fill(draft);
        await whole.click();
        await expect(editor).toHaveValue(new RegExp('甲\\.txt'));
        await selectText(page, body.locator('code'), '小组甲带绘本。');
        await expect(quote).toBeEnabled();
        await page.reload();
        await expect(quote).toBeDisabled();
        await button('继续修改').click();
        await expect(editor).toHaveValue(new RegExp('甲\\.txt'));
        await page.goto(url + '&runId=' + first.id);
        await expect(page.getByRole('link', { name: '查看最新版本' })).toBeVisible();
        await expect(button('继续修改')).toHaveCount(0);
        await expect(quote).toHaveCount(0);
        await expect(whole).toHaveCount(0);
        await expect(button('确认演示')).toHaveCount(0);
        await capture('historical');
        actions = ['download'];
        await page.goto(url);
        await expect(button('下载')).toBeVisible();
        await expect(quote).toHaveCount(0);
        await expect(whole).toHaveCount(0);
        await expect(button('继续修改')).toHaveCount(0);
        await capture('readonly');
        expect(writes).toEqual([]);
      } finally {
        await page.close();
        await server.stop();
      }
    },
  );
}
