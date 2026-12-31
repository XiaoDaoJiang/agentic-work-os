import { expect, test } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestService } from '../../tools/test-service.mjs';

const time = '2026-12-26T05:30:00Z';
const work = {
  id: 'sample-work',
  title: '社区换书活动',
  mode: 'demo',
  state: 'ready',
  updatedAt: time,
  archivedAt: null,
  latestRunId: 'sample-run-3',
};
function attempt(version, state, instruction) {
  return { id: `sample-run-${version}`, instruction, state, createdAt: time, finishedAt: time };
}
const first = attempt(1, 'ready', '请写一份下午三点开始的换书活动通知。');
const failed = attempt(2, 'failed', '请试着增加一张海报。');
const latest = attempt(3, 'ready', '请把活动提前，并补充雨天安排。');
const file = (name, text) => ({ name, mimeType: 'text/plain', base64: Buffer.from(text).toString('base64') });
const before = {
  summary: '活动通知\n下午三点开始。\n欢迎带一本书。',
  outputs: [file('notice.txt', 'three'), file('old.txt', 'old'), file('same.txt', 'same')],
};
const after = {
  summary: '活动通知\n下午两点开始。\n欢迎带一本书。',
  outputs: [file('notice.txt', 'two'), file('rain.txt', 'rain'), file('same.txt', 'same')],
};
function detail(current, result, actions) {
  return {
    work,
    history: [first, failed, latest],
    current,
    progress: [],
    result,
    actions,
    notice: null,
    packageHash: null,
  };
}

test('latest and prior results can be compared without changing the version to confirm', async ({
  page,
}, testInfo) => {
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-compare-desktop-')));
  const reads = [];
  const confirmations = [];
  await page.route('**/api/works', (route) =>
    route.fulfill({ json: { works: [work], examples: [], busy: false, activeWorkId: null } }),
  );
  await page.route(/\/api\/works\/sample-work(?:\/accept|\?runId=[^&]+)?$/, async (route) => {
    const url = new URL(route.request().url());
    const runId = url.searchParams.get('runId');
    if (url.pathname.endsWith('/accept')) {
      confirmations.push(route.request().postDataJSON());
      await route.fulfill({ json: detail({ ...latest, state: 'accepted' }, after, []) });
      return;
    }
    if (runId) reads.push(runId);
    if (runId && reads.length === 1) {
      await route.fulfill({ status: 503, json: {} });
      return;
    }
    if (runId && reads.length === 2) {
      await route.fulfill({ json: { ...detail(first, before, []), work: { ...work, id: 'other-work' } } });
      return;
    }
    await route.fulfill({
      json: runId ? detail(first, before, ['download']) : detail(latest, after, ['accept', 'revise']),
    });
  });
  try {
    await page.goto(`${service.origin}/?work=${work.id}`);
    const confirm = page.getByRole('button', { name: '确认演示' });
    await expect(confirm).toBeEnabled();
    expect(reads).toEqual([]);

    const compare = page.getByText('与上一版成果对照', { exact: true });
    await expect(compare).toBeVisible();
    await compare.focus();
    await compare.press('Enter');
    const comparison = page.getByRole('region', { name: '成果对照' });
    const retry = comparison.getByRole('button', { name: '重新读取上一版' });
    await expect(retry).toBeVisible();
    await retry.press('Enter');
    await expect(comparison).toBeFocused();
    await expect(retry).toBeVisible();
    await expect(comparison.getByText(first.instruction)).toHaveCount(0);
    await retry.press('Enter');
    await expect(comparison.getByRole('heading', { name: '第 1 次 · 上一版' })).toBeVisible();
    await expect(comparison.getByRole('heading', { name: '第 3 次 · 最新版' })).toBeVisible();
    await expect(comparison.getByText(first.instruction)).toBeVisible();
    await expect(comparison.getByText(latest.instruction)).toBeVisible();
    await expect(comparison.getByText('下午三点开始。')).toBeVisible();
    await expect(comparison.getByText('下午两点开始。')).toBeVisible();
    await expect(comparison.getByText('欢迎带一本书。')).toHaveCount(0);
    await expect(comparison.getByText('正文有变化')).toBeVisible();
    await expect(comparison.getByRole('list', { name: '文件变化' }).getByRole('listitem')).toContainText([
      '新增rain.txt',
      '修改notice.txt',
      '移除old.txt',
    ]);
    await expect(comparison.getByText('same.txt')).toHaveCount(0);
    expect(reads).toEqual([first.id, first.id, first.id]);
    expect(confirmations).toHaveLength(0);
    if (process.env.WORKOS_COMPARE_SCREENSHOTS === '1') {
      await page.screenshot({ path: testInfo.outputPath('desktop-comparison.png'), fullPage: true });
    }
    await confirm.click();
    await expect
      .poll(() => confirmations)
      .toEqual([expect.objectContaining({ runId: latest.id, packageHash: null })]);
  } finally {
    await page.close();
    await service.stop();
  }
});

test('at 320px the demo can compare, read the original and return to revise or confirm', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-compare-mobile-')));
  const original = '请拟一份社区换书活动的待办清单。';
  const revised = '增加一份雨天备用方案。';
  try {
    await page.goto(service.origin);
    await page.getByRole('textbox', { name: '你想完成什么？' }).fill(original);
    await page.getByRole('button', { name: '开始演示' }).click();
    const confirm = page.getByRole('button', { name: '确认演示' });
    const revise = page.getByRole('button', { name: '继续修改' });
    await expect(confirm).toBeEnabled({ timeout: 10_000 });
    await expect(page.getByText('与上一版成果对照')).toHaveCount(0);
    await revise.press('Enter');
    const editor = page.getByRole('textbox', { name: '这次想改什么？' });
    await expect(editor).toBeFocused();
    await editor.fill(revised);
    await editor.press('Control+Enter');
    await expect(page.getByText(revised)).toBeVisible();
    await expect(confirm).toBeEnabled({ timeout: 10_000 });

    const compare = page.getByText('与上一版成果对照', { exact: true });
    await expect(compare).toBeVisible();
    await compare.press('Enter');
    const comparison = page.getByRole('region', { name: '成果对照' });
    await expect(comparison.getByText(original)).toBeVisible();
    await expect(comparison.getByText(revised)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    if (process.env.WORKOS_COMPARE_SCREENSHOTS === '1') {
      await page.screenshot({ path: testInfo.outputPath('mobile-comparison.png'), fullPage: true });
    }
    await comparison.getByRole('link', { name: '打开上一版成果' }).press('Enter');
    const returnToLatest = page.getByRole('link', { name: '查看最新版本' });
    await expect(returnToLatest).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect(revise).toHaveCount(0);
    await returnToLatest.press('Enter');
    await expect(confirm).toBeEnabled();
    await revise.press('Enter');
    await expect(editor).toBeFocused();
    await editor.press('Escape');
    await expect(revise).toBeFocused();
    await confirm.press('Enter');
    await expect(page.locator('.work-meta')).toContainText('演示已确认');
  } finally {
    await page.close();
    await service.stop();
  }
});

test('comparison distinguishes a file-only update from identical results', async ({ page }) => {
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-compare-files-')));
  let result = { ...before, outputs: [file('notice.txt', 'changed'), ...before.outputs.slice(1)] };
  await page.route('**/api/works', (route) =>
    route.fulfill({ json: { works: [work], examples: [], busy: false, activeWorkId: null } }),
  );
  await page.route(/\/api\/works\/sample-work(?:\?runId=[^&]+)?$/, (route) =>
    route.fulfill({
      json: new URL(route.request().url()).searchParams.has('runId')
        ? detail(first, before, [])
        : detail(latest, result, []),
    }),
  );
  try {
    await page.goto(`${service.origin}/?work=${work.id}`);
    const compare = page.getByText('与上一版成果对照', { exact: true });
    const comparison = page.getByRole('region', { name: '成果对照' });
    await compare.click();
    await expect(comparison.getByText('正文相同')).toBeVisible();
    await expect(comparison.getByRole('list', { name: '文件变化' })).toContainText('修改notice.txt');
    result = before;
    await page.reload();
    await compare.click();
    await expect(comparison.getByText('正文相同')).toBeVisible();
    await expect(comparison.getByText('文件相同')).toBeVisible();
    await expect(comparison.getByRole('list', { name: '文件变化' })).toHaveCount(0);
  } finally {
    await page.close();
    await service.stop();
  }
});

for (const [width, height] of [
  [1280, 720],
  [1440, 900],
]) {
  test('select older results on current and historical pages at ' + width, async ({ page }) => {
    const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-pair-')));
    const second = attempt(2, 'retained', '第二版要求');
    const fourth = attempt(4, 'ready', '第四版要求');
    const history = [first, second, latest, fourth];
    const item = { ...work, latestRunId: fourth.id };
    const posts = [];
    await page.route(/\/api\/works(?:[/?].*)?$/, (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== 'GET') {
        posts.push(url.pathname);
        return route.abort();
      }
      if (url.pathname === '/api/works')
        return route.fulfill({ json: { works: [item], examples: [], busy: false, activeWorkId: null } });
      const current = history.find((x) => x.id === url.searchParams.get('runId')) ?? fourth;
      return route.fulfill({
        json: {
          ...detail(
            current,
            { summary: '稿件' + current.id, outputs: [] },
            current === fourth ? ['accept', 'revise'] : [],
          ),
          history,
          work: item,
        },
      });
    });
    try {
      await page.setViewportSize({ width, height });
      await page.goto(service.origin + '/?work=' + work.id);
      const compare = page.locator('.result-comparison summary');
      const select = page.getByRole('combobox', { name: '对照版本' });
      const panel = page.getByRole('region', { name: '成果对照' });
      await compare.press('Enter');
      await expect(panel).toContainText(latest.instruction);
      await expect(select).toBeVisible();
      await select.selectOption(first.id);
      await expect(panel).toContainText(first.instruction);
      await expect(panel).toContainText('第 4 次 · 最新版');
      await expect(panel).not.toContainText(latest.instruction);
      await expect(page.getByRole('button', { name: '确认演示' })).toBeEnabled();
      await page.getByRole('link', { name: /第 3 次/ }).press('Enter');
      await expect(page.getByRole('link', { name: '查看最新版本' })).toBeVisible();
      await compare.press('Enter');
      await expect(panel).toContainText(second.instruction);
      await select.focus();
      await select.press('End');
      await expect(select).toHaveValue(first.id);
      await expect(panel).toContainText(first.instruction);
      await expect(panel).toContainText('第 3 次 · 当前查看');
      await expect(panel).not.toContainText('最新版');
      await expect(page.getByRole('button', { name: /确认演示|继续修改|引用选段/ })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(posts).toEqual([]);
    } finally {
      await page.close();
      await service.stop();
    }
  });
}
test('repeated visible text has distinct positions in body and file quotes', async ({ page }) => {
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-quote-location-')));
  const repeated = '下午两点，下午两点';
  const result = { summary: repeated, outputs: [file('计划.txt', repeated)] };
  await page.route(/\/api\/works(?:[/?].*)?$/, (route) =>
    route.fulfill({
      json:
        new URL(route.request().url()).pathname === '/api/works'
          ? { works: [work], examples: [], busy: false, activeWorkId: null }
          : detail(latest, result, ['revise']),
    }),
  );
  try {
    await page.goto(service.origin + '/?work=' + work.id);
    const button = (name) => page.getByRole('button', { name, exact: true });
    for (const target of ['正文选段', '文件选段']) {
      if (target === '文件选段') await button('计划.txt').click();
      for (const offset of [0, 5]) {
        await page.locator('.result-body').evaluate((body, start) => {
          const node = document.createTreeWalker(body, NodeFilter.SHOW_TEXT).nextNode();
          document.getSelection().setBaseAndExtent(node, start + 4, node, start);
        }, offset);
        await button('引用选段').click();
        const draft = page.getByRole('textbox', { name: '这次想改什么？' });
        await expect(draft).toHaveValue(
          new RegExp(target + '.*显示文本第 ' + (offset + 1) + ' 至 ' + (offset + 4) + ' 字'),
        );
        expect((await draft.inputValue()).split('「下午两点」').length - 1).toBe(
          (target === '文件选段' ? 2 : 0) + (offset ? 2 : 1),
        );
      }
    }
  } finally {
    await page.close();
    await service.stop();
  }
});

test('Codex 子助手仅在所属请求下可展开查看', async ({ page }) => {
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-children-')));
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 730, height: 850 });
    await page.route('**/api/works', route => route.fulfill({ json: { works: [work], examples: [], busy: false } }));
    await page.route('**/api/works/sample-work', route => route.fulfill({ json: {
      ...detail(latest, after, []),
      progress: [{label:'已收到要求',status:'complete',assistants:[
        {id:'one',parent:null,status:'已完成'},
        {id:'two',parent:'one',status:'已完成',result:'已核对雨天安排'},
      ]}],
    }}));
    await page.goto(service.origin + '/?work=' + work.id);
    const trigger = page.getByText('Codex 子助手（2）· 仅可查看');
    await expect(trigger).toBeVisible({ timeout: 3000 });
    await trigger.press('Enter');
    const panel = trigger.locator('..');
    await expect(panel).toContainText('子助手 1 · 已完成');
    await expect(panel).toContainText('由子助手 1 委派');
    await expect(panel.getByText('已核对雨天安排')).toBeVisible();
    await expect(panel.locator('button,input,textarea')).toHaveCount(0);
  } finally {
    await service.stop();
  }
});
