import { expect, test as base } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '../../apps/server/dist/app.js';

const title = '换书会的筹备工作';
const goal = '列出物资、人员与雨天安排。'.repeat(80);
const createdAt = '2026-11-17T08:00:00Z';

function attempt(version, state) {
  return {
    id: 'run_' + version,
    instruction: goal,
    state,
    createdAt,
    finishedAt: state === 'running' ? null : createdAt,
  };
}

function detail(state, version = 1) {
  const current = attempt(version, state);
  const running = state === 'running';
  const ready = state === 'ready';
  const history = version === 1 ? [current] : [attempt(1, 'cancelled'), current];
  const stage = version === 1 ? '准备独立工作目录' : '核对文件并保存成果';
  return {
    work: {
      id: 'work_a',
      title,
      mode: 'demo',
      state,
      updatedAt: createdAt,
      archivedAt: null,
      latestRunId: current.id,
    },
    current,
    history,
    progress: [
      ...Array.from({ length: 17 }, (_, i) => ({
        label: '步骤 ' + (i + 1) + ' ' + goal.slice(0, 65),
        status: 'complete',
      })),
      {
        label: running ? stage : ready ? '已保存本次成果' : '工作结束',
        status: running ? 'active' : ready ? 'complete' : 'error',
      },
    ],
    actions: running ? ['cancel'] : ready ? ['accept', 'revise'] : ['revise'],
    result: ready ? { summary: '换书会最终安排', outputs: [] } : null,
    packageHash: null,
    notice: null,
  };
}

const test = base.extend({
  studio: async ({ page }, runTest) => {
    const directory = mkdtempSync(join(tmpdir(), 'workos-progress-'));
    const service = await createApplication({
      port: 0,
      databasePath: join(directory, 'studio.sqlite'),
      staticDir: resolve('apps/web/dist'),
    });
    const studio = {
      selected: detail('running'),
      busy: true,
      posts: [],
      origin: service.origin,
      open: () => page.goto(service.origin + '/?work=work_a'),
      cancel: () => page.getByRole('button', { name: '停止工作' }),
      hold: Promise.withResolvers(),
      response: { json: detail('cancelled') },
      offline: false,
    };
    await page.route(/\/api\/works(?:\/|$|\?)/, async (route) => {
      const { selected, busy } = studio;
      if (route.request().method() === 'POST') {
        studio.posts.push(route.request().postDataJSON());
        await studio.hold.promise;
        return studio.response ? route.fulfill(studio.response) : route.abort();
      }
      if (studio.offline) return route.abort();
      const list = {
        works: [selected.work],
        busy,
        activeWorkId: busy ? selected.work.id : null,
        examples: [],
      };
      return route.fulfill({ json: route.request().url().endsWith('/works') ? list : selected });
    });
    try {
      await runTest(studio);
    } finally {
      studio.hold.resolve();
      await page.close();
      await service.close();
    }
  },
});

for (const width of [1280, 1440])
  test(
    'a pending result allows a separate draft while a running task blocks it at ' + width,
    async ({ page, studio }, info) => {
      await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
      studio.selected = detail('ready');
      studio.selected.work.mode = 'codex';
      studio.busy = false;
      await studio.open();
      await expect(page.getByRole('button', { name: '验收成果' })).toBeEnabled();
      await page.getByRole('link', { name: '新工作', exact: true }).press('Enter');
      const input = page.locator('#instruction');
      await input.fill('一项独立工作');
      const start = page.getByRole('button', { name: '开始演示' });
      await expect(start).toBeEnabled();
      await page.screenshot({ path: info.outputPath('unblocked.png') });
      studio.busy = true;
      studio.selected = detail('running');
      await page.reload();
      await expect(input).toHaveValue('一项独立工作');
      await expect(start).toBeDisabled();
      await expect(page.getByText('已有工作在进行，结束后可以开始新工作。')).toBeVisible();
      expect(studio.posts).toEqual([]);
    },
  );

test('the current stage and stop stay above long requests and step history', async ({ page, studio }) => {
  await page.setViewportSize({ width: 320, height: 684 });
  studio.selected = detail('running', 2);
  await studio.open();
  await expect(page.getByText('核对文件并保存成果')).toBeInViewport({ ratio: 1 });
  await expect(studio.cancel()).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('正在准备成果')).toHaveCount(0);
  const earlier = page.getByText(/^步骤 1 /);
  await expect(earlier).toBeHidden();
  await page.locator('summary').filter({ hasText: '步骤' }).press('Enter');
  await expect(earlier).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a late stop receipt cannot replace the second run or announce a stop on it', async ({
  page,
  studio,
}) => {
  await studio.open();
  await studio.cancel().click();
  await expect.poll(() => studio.posts.length).toBe(1);
  studio.selected = detail('running', 2);
  const currentStage = page.getByText('核对文件并保存成果');
  await expect(currentStage).toBeVisible();
  await expect(studio.cancel()).toBeEnabled();
  await expect(page.getByRole('main')).not.toContainText('等待停止确认');
  const resumed = page.waitForRequest('**/api/works');
  studio.offline = true;
  studio.hold.resolve();
  await resumed;
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(currentStage).toBeVisible();
  studio.offline = false;
  await page.getByRole('button', { name: '重新读取' }).click();
  await expect(studio.cancel()).toBeEnabled();
  await expect(page.getByRole('main')).not.toContainText(/已请求停止|等待停止确认/);
  expect(studio.posts.map((item) => item.runId)).toEqual(['run_1']);
});

test('natural completion wins a delayed stop conflict without a stale error', async ({ page, studio }) => {
  await studio.open();
  studio.response = {
    status: 409,
    json: { code: 'WORK_ACTION_UNAVAILABLE', message: '请刷新后查看可用操作' },
  };
  await studio.cancel().click();
  await expect.poll(() => studio.posts.length).toBe(1);
  studio.selected = detail('ready');
  studio.busy = false;
  const accept = page.getByRole('button', { name: '确认演示' });
  await expect(accept).toBeVisible();
  const response = page.waitForResponse('**/cancel');
  studio.hold.resolve();
  expect((await response).status()).toBe(409);
  await expect(accept).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('main')).not.toContainText(/已停止|等待停止确认/);
});

test('stop is single-flight and waits for the service to confirm a terminal state', async ({
  page,
  studio,
}) => {
  await studio.open();
  studio.response = { json: studio.selected };
  await studio.cancel().press('Enter');
  await expect(studio.cancel()).toBeDisabled();
  await page.keyboard.press('Enter');
  const waiting = page.getByText(/等待停止确认/);
  await expect(waiting).toBeVisible();
  const response = page.waitForResponse('**/cancel');
  studio.hold.resolve();
  await response;
  await expect(studio.cancel()).toBeDisabled();
  await expect(waiting).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('已停止');
  studio.selected = detail('cancelled');
  studio.busy = false;
  await expect(page.getByRole('button', { name: '继续修改' })).toBeEnabled();
  await expect(waiting).toBeHidden();
  expect(studio.posts).toHaveLength(1);
});

test('a dropped stop is retryable on the same run only after reconnecting', async ({ page, studio }) => {
  await studio.open();
  studio.response = null;
  await studio.cancel().click();
  await expect.poll(() => studio.posts.length).toBe(1);
  studio.offline = true;
  studio.hold.resolve();
  await expect(page.getByRole('button', { name: '重新读取' })).toBeVisible();
  await expect(studio.cancel()).toBeDisabled();
  await expect(page.getByRole('main')).not.toContainText('已停止');
  studio.offline = false;
  await page.getByRole('button', { name: '重新读取' }).click();
  await expect(page.getByRole('alert')).toContainText('停止请求未确认。可再次选择「停止工作」。');
  await expect(page.getByRole('alert')).not.toContainText('无法连接本地服务');
  await expect(studio.cancel()).toBeEnabled();
  expect(studio.posts).toHaveLength(1);
  studio.response = { json: detail('cancelled') };
  await studio.cancel().click();
  await expect.poll(() => studio.posts.length).toBe(2);
  expect(studio.posts[1]).toEqual(studio.posts[0]);
  studio.selected = detail('cancelled');
  await expect(page.getByRole('button', { name: '继续修改' })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('unknown resources block starts until recovery, without an automatic retry', async ({
  page,
  studio,
}) => {
  studio.selected = {
    ...detail('interrupted'),
    actions: ['archive'],
    notice: '本机资源仍被锁定。已有结果可以查看，等待资源检查后再继续。',
  };
  await page.goto(studio.origin);
  await expect(page.getByRole('main')).toContainText('暂时不能开始新工作');
  await page.getByRole('textbox', { name: '你想完成什么？' }).fill('新的活动目标');
  await expect(page.getByRole('button', { name: '开始演示' })).toBeDisabled();
  await page.keyboard.press('Control+Enter');
  await page.getByRole('link', { name: '查看当前工作' }).click();
  await expect(page.getByRole('main')).toContainText('本机资源仍被锁定');
  const revise = page.getByRole('button', { name: '继续修改' });
  await expect(revise).toHaveCount(0);
  studio.selected = detail('interrupted');
  studio.busy = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(revise).toBeEnabled();
  await expect(page.getByRole('main')).not.toContainText('本机资源仍被锁定');
  expect(studio.posts).toHaveLength(0);
});

for (const mode of ['demo', 'codex']) {
  test(`a ${mode} result without accept never prompts a decision in detail or search`, async ({
    page,
    studio,
  }) => {
    const label = mode === 'demo' ? '未确认' : '未验收';
    const previous = mode === 'demo' ? '等你确认' : '等你验收';
    const data = detail('ready');
    data.work.mode = mode;
    data.actions = mode === 'demo' ? ['archive'] : ['reject'];
    data.result = null;
    studio.selected = data;
    await studio.open();
    await expect(page.getByText('这次没有可读成果')).toBeVisible();
    await expect(page.getByRole('main')).toContainText(label);
    await expect(page.getByRole('link', { name: /第 1 次/ })).toContainText(label);
    await expect(page.getByRole('button', { name: /确认演示|验收成果|下载/ })).toHaveCount(0);
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog');
    for (const keyword of [previous, label]) {
      await dialog.getByRole('searchbox').fill(keyword);
      await expect(dialog.getByRole('link')).toContainText(title);
      await expect(dialog.getByRole('link')).toContainText(label);
    }
    await expect(page.getByText(previous, { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    if (mode === 'codex') {
      data.result = { summary: '可阅读但不可验收', outputs: [] };
      data.actions = ['reject', 'revise'];
      await page.reload();
      await expect(page.getByRole('button', { name: '退回成果' })).toBeEnabled();
      await expect(page.getByRole('button', { name: '验收成果' })).toHaveCount(0);
      await expect(page.getByRole('main')).not.toContainText(previous);
      await page.getByRole('button', { name: '继续修改' }).click();
      await expect(page.getByRole('textbox')).toHaveAccessibleDescription(/保留.*新的一版/);
      await expect(page.getByRole('textbox')).not.toHaveAccessibleDescription(/退回/);
    }
  });
}

test('a past acceptance remains visible separately from current download availability', async ({
  page,
  studio,
}) => {
  const data = detail('accepted');
  data.work.mode = 'codex';
  data.actions = ['archive'];
  studio.selected = data;
  await studio.open();
  await expect(page.getByRole('main')).toContainText('已验收');
  await expect(page.getByRole('main')).toContainText('暂不可下载');
  await expect(page.getByRole('button', { name: /下载|清理|验收成果/ })).toHaveCount(0);
  data.result = { summary: '已保存的安排', outputs: [] };
  await page.reload();
  await expect(page.getByText(data.result.summary)).toBeVisible();
  await expect(page.getByRole('main')).toContainText('暂不可下载');
  data.actions.push('download');
  await page.reload();
  await expect(page.getByRole('button', { name: '下载' })).toBeEnabled();
  await expect(page.getByRole('main')).not.toContainText('暂不可下载');
});

test('hidden work waits until visible to fetch the latest progress', async ({ page, studio }) => {
  await page.clock.install();
  await studio.open();
  await expect(studio.cancel()).toBeEnabled();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const reads = [];
  page.on('request', (request) => reads.push(new URL(request.url()).pathname));
  studio.selected = detail('running', 2);
  await page.clock.fastForward(6000);
  await expect(page.getByText('准备独立工作目录')).toBeVisible();
  expect(reads).toEqual([]);
  const held = Promise.withResolvers();
  await page.route(
    '**/api/works/work_a',
    async (route) => {
      await held.promise;
      await route.fallback();
    },
    { times: 1 },
  );
  const resumed = page.waitForRequest('**/api/works/work_a');
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await resumed;
  try {
    await expect(studio.cancel()).toBeDisabled();
  } finally {
    held.resolve();
  }
  await expect(page.getByText('核对文件并保存成果')).toBeVisible();
  await expect(studio.cancel()).toBeEnabled();
  expect(studio.posts).toEqual([]);
});

for (const end of ['ready', 'cancelled']) {
  test('notes during execution are drafts until explicitly sent after ' + end, async ({ page, studio }) => {
    await page.setViewportSize(end === 'ready' ? { width: 1280, height: 720 } : { width: 1440, height: 900 });
    await studio.open();
    const note = page.getByRole('textbox', { name: '补充要求' });
    await page.getByText('先记下补充要求', { exact: true }).click({ timeout: 5000 });
    await note.fill('雨天改到室内');
    await page.reload();
    await expect(note).toHaveValue('雨天改到室内');
    await expect(studio.cancel()).toBeEnabled();
    studio.selected = detail(end);
    studio.busy = false;
    await page.getByRole('button', { name: '继续修改' }).click();
    const editor = page.getByRole('textbox', { name: '这次想改什么？' });
    await expect(editor).toHaveValue('雨天改到室内');
    expect(studio.posts).toEqual([]);
    studio.response = { json: detail('running', 2) };
    studio.hold.resolve();
    await page.getByRole('button', { name: '开始修改（演示）' }).click();
    await expect.poll(() => studio.posts.length).toBe(1);
    expect(studio.posts[0]).toMatchObject({ instruction: '雨天改到室内', runId: 'run_1' });
  });
}

test('a checklist compares the brief, standing requirements and delivered files without deciding', async ({
  page,
  studio,
}) => {
  studio.selected = detail('ready', 2);
  studio.busy = false;
  studio.selected.current.instruction = '再准备活动海报';
  studio.selected.current.requirements = '费用不能超过五百元';
  studio.selected.result.outputs.push({ name: '活动.svg', mimeType: 'image/svg+xml', base64: 'PHN2Zy8+' });
  await studio.open();
  const check = page.getByText('对照要求', { exact: true });
  await check.click({ timeout: 5000 });
  const panel = page.getByRole('group', { name: '对照要求' });
  await expect(panel).toContainText(goal);
  await expect(panel).toContainText('费用不能超过五百元');
  await expect(panel).toContainText('再准备活动海报');
  await expect(panel).toContainText('活动.svg');
  await panel.getByRole('checkbox').first().check();
  expect(studio.posts).toEqual([]);
  await expect(page.getByRole('button', { name: '确认演示' })).toBeEnabled();
  studio.selected = detail('ready', 3);
  await page.reload();
  await check.click();
  await expect(panel.getByRole('checkbox').first()).not.toBeChecked();
  await expect(panel).not.toContainText('活动.svg');
});

async function useControlledTimeouts(page) {
  await page.clock.install();
  await page.addInitScript(() => {
    AbortSignal.timeout = (ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('test deadline', 'TimeoutError')), ms);
      return controller.signal;
    };
  });
}

test('a lost cleanup reply is not a successful cleanup even when the button disappears', async ({
  page,
  studio,
}) => {
  studio.selected = acceptedVersion();
  studio.busy = false;
  await studio.open();
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('清理本地副本').click();
  await button('确认清理').click();
  await expect.poll(() => studio.posts.length).toBe(1);
  studio.busy = true;
  studio.selected.actions = ['archive'];
  studio.response = null;
  studio.hold.resolve();
  await expect(page.getByText(/操作结果尚未确认/)).toBeVisible();
  await expect(button('清理本地副本')).toHaveCount(0);
  await expect(page.getByText(/已移走本地副本/)).toHaveCount(0);
  expect(studio.posts).toHaveLength(1);
});

function acceptedVersion() {
  const work = detail('accepted');
  work.work.mode = 'codex';
  work.result = { summary: '本周计划', outputs: [] };
  work.packageHash = 'd'.repeat(64);
  work.actions = ['archive', 'cleanup', 'download'];
  return work;
}

test('a 36-second cleanup must finish before archive even when polling temporarily hides cleanup', async ({
  page,
  studio,
}) => {
  await useControlledTimeouts(page);
  studio.selected = acceptedVersion();
  studio.busy = false;
  const button = (name) => page.getByRole('button', { name, exact: true });
  const archive = button('归档');
  const statuses = [];
  let completed = false;
  await page.route('**/api/works/work_a/archive', (route) => {
    if (!completed) {
      statuses.push(409);
      return route.fulfill({ status: 409, json: { code: 'BUSY', message: '另一操作尚未完成' } });
    }
    statuses.push(200);
    studio.selected.work.archivedAt = createdAt;
    studio.selected.actions = ['restore', 'download'];
    return route.fulfill({ json: studio.selected });
  });
  await studio.open();
  await button('清理本地副本').click();
  await button('确认清理').click();
  await expect.poll(() => studio.posts.length).toBe(1);
  studio.busy = true;
  studio.selected.actions = ['archive'];
  await page.clock.fastForward(4000);
  await expect(button('清理本地副本')).toHaveCount(0);
  await expect(archive).toBeDisabled();
  await page.clock.fastForward(27000);
  await page.clock.runFor(100);
  await archive.evaluate((element) => element.click());
  await page.clock.runFor(100);
  await page.clock.fastForward(5000);
  completed = true;
  studio.busy = false;
  studio.selected.actions = ['archive', 'download'];
  studio.response = { json: studio.selected };
  studio.hold.resolve();
  await expect(archive).toBeEnabled();
  expect(statuses).toEqual([]);
  await expect(page.getByText('已移走本地副本，原有成果和记录仍可查看。')).toBeVisible();
  await archive.click();
  await expect(button('移出归档')).toBeVisible();
  expect(statuses).toEqual([200]);
  expect(studio.posts).toHaveLength(1);
});

test('a lightweight archive request still times out and can be retried with its original id', async ({
  page,
  studio,
}) => {
  await useControlledTimeouts(page);
  studio.selected = acceptedVersion();
  studio.busy = false;
  await studio.open();
  const archive = page.getByRole('button', { name: '归档', exact: true });
  await archive.click();
  await expect.poll(() => studio.posts.length).toBe(1);
  await page.clock.fastForward(31000);
  await expect(page.getByText(/本地服务响应超时/)).toBeVisible();
  await expect(archive).toBeEnabled();
  studio.selected.work.archivedAt = createdAt;
  studio.selected.actions = ['restore'];
  studio.response = { json: studio.selected };
  await archive.click();
  await expect.poll(() => studio.posts.length).toBe(2);
  expect(studio.posts[1]).toEqual(studio.posts[0]);
  studio.hold.resolve();
  await expect(page.getByRole('button', { name: '移出归档' })).toBeVisible();
});

test('an unresponsive cleanup eventually unlocks without confirming success or resubmitting', async ({
  page,
  studio,
}) => {
  await useControlledTimeouts(page);
  studio.selected = acceptedVersion();
  studio.busy = false;
  const button = (name) => page.getByRole('button', { name, exact: true });
  await studio.open();
  await button('清理本地副本').click();
  await button('确认清理').click();
  await expect.poll(() => studio.posts.length).toBe(1);
  await page.clock.fastForward(300_000);
  await expect(button('归档')).toBeDisabled();
  await page.clock.fastForward(31_000);
  await expect(button('归档')).toBeEnabled();
  await expect(page.getByText(/操作结果尚未确认/)).toBeVisible();
  await expect(page.getByText(/已移走本地副本/)).toHaveCount(0);
  expect(studio.posts).toHaveLength(1);
  const nav = page.getByRole('link', { name: '新工作', exact: true });
  await nav.press('Enter');
  await expect(page.locator('#instruction')).toBeVisible();
});
