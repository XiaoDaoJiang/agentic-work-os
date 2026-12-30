import { test as base, expect } from '@playwright/test';
import { join, resolve } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../../apps/server/dist/app.js';

const test = base.extend({
  studio: async ({ page }, run) => {
    const dir = mkdtempSync(join(tmpdir(), 'practice-browser-'));
    const app = await createApplication({
      databasePath: join(dir, 'test.sqlite'),
      port: 0,
      intervalMs: 20,
      staticDir: resolve('apps/web/dist'),
    });
    const api = async (path, data) => {
      const response = await page.request.fetch(
        app.origin + '/api' + path,
        !data
          ? {}
          : {
              method: 'POST',
              headers: { Origin: app.origin, 'X-WorkOS-Session': (await api('/session')).session_token },
              data,
            },
      );
      expect(response.ok()).toBe(true);
      return response.json();
    };
    async function create(instruction, project) {
      const { work, current } = await api('/works', { mode: 'demo', instruction, requestId: randomUUID() });
      const path = '/works/' + work.id;
      await api(path + '/organization', { project, revision: 0, parentId: null, tags: [], directories: [] });
      for (let i = 0; i < 120; i++) {
        if ((await api(path)).current.state === 'ready') break;
        await delay(10);
      }
      await api(path + '/accept', { runId: current.id, packageHash: null, requestId: randomUUID() });
      return work.id;
    }
    const button = (name) => page.getByRole('button', { name, exact: true });
    const open = (id) => page.goto(app.origin + '/?work=' + id);
    try {
      await run({ api, button, create, open, origin: app.origin });
    } finally {
      await page.close();
      await app.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  },
});

test('a practice and text material must share a project in either selection order', async ({ page, studio }) => {
  const { api, button, create, open, origin } = studio;
  const source = await create('绿厅预算', '绿厅');
  const quote = await create('蓝厅报价', '蓝厅');
  const other = await create('绿厅报价', '绿厅');
  const path = '/works/' + source;
  const { choices: [practice] } = await api(path + '/practices', {
    action: 'save', text: '单列税项', runId: (await api(path)).current.id,
  });
  async function choosePractice() {
    await open(source);
    await button('下次也这样做').click();
    await button('用这条做法新建').click();
  }
  const input = page.locator('#instruction');
  const material = page.getByRole('group', { name: '选用的文字材料' });
  const alert = page.getByRole('alert');
  const start = button('开始演示');
  await choosePractice();
  await input.fill('新预算要点');
  await open(quote);
  await button('引用到新工作').click();
  await expect(alert).toContainText(/项目不同.*移除做法/);
  await expect(page).toHaveURL(origin + '/?work=' + quote);
  await page.goto(origin);
  await expect(input).toHaveValue('新预算要点');
  await expect(page.getByText(practice.text, { exact: true })).toBeVisible();
  await expect(material).toHaveCount(0);
  await button('移除做法').click();

  await open(quote);
  await button('引用到新工作').click();
  await material.getByRole('checkbox').check();
  await choosePractice();
  await expect(alert).toContainText(/项目不同.*移除材料/);
  await page.goto(origin);
  await expect(material.getByRole('checkbox')).toBeChecked();
  await expect(button('移除做法')).toHaveCount(0);

  await page.evaluate(({ id, sourceWorkId, mode }) => {
    sessionStorage.setItem('workos:studio:practices', JSON.stringify({ create: { id, sourceWorkId, mode } }));
  }, practice);
  await page.reload();
  await expect(alert).toContainText(/项目不同.*移除做法.*移除.*材料/);
  await expect(material).toContainText('蓝厅报价');
  await expect(page.getByText(practice.text, { exact: true })).toBeVisible();
  await expect(start).toBeDisabled();
  await button('移除').click();
  await expect(start).toBeEnabled();
  await open(other);
  await button('引用到新工作').click();
  await material.getByRole('checkbox').check();
  await page.route('**/practices', (route) => route.abort(), { times: 1 });
  await page.reload();
  await expect(alert).toContainText('暂时无法读取做法');
  await expect(material).toContainText('绿厅报价');
  await expect(start).toBeDisabled();
  await page.reload();
  await expect(input).toHaveValue('新预算要点');
  await expect(start).toBeEnabled();
  await start.click();
  await expect(button('有用')).toBeVisible();
  await expect(page.getByRole('group', { name: '本次文字材料' })).toContainText('绿厅报价');
});

test('a disabled practice cannot invalidate a usable original or start new work', async ({ page, studio }) => {
  const { api, button, create, open } = studio;
  const budget = await create('预算模板', '绿厅');
  const quote = await create('场地报价', '绿厅');
  const path = '/works/' + budget;
  const { choices: [practice] } = await api(path + '/practices', {
    action: 'save', text: '单列税项', runId: (await api(path)).current.id,
  });
  await open(quote);
  await button('引用到新工作').click();
  const material = page.getByRole('group', { name: '选用的文字材料' });
  await material.getByRole('checkbox').check();
  await page.locator('#instruction').fill('整理报价');
  await open(budget);
  await button('下次也这样做').click();
  await button('用这条做法新建').click();
  const start = button('开始演示');
  await expect(start).toBeEnabled();
  await page.route('**/api/works', (route) => route.request().method() === 'POST'
    ? route.fulfill({
        status: 409,
        json: { code: 'PRACTICE_PROJECT_MISMATCH', message: '做法与文字材料的项目不同。' },
      })
    : route.continue());
  await start.click();
  await expect(page.getByRole('alert')).toContainText('项目不同');
  await expect(material.getByRole('checkbox')).toBeChecked();
  await expect(button('重新核对原稿')).toHaveCount(0);
  await expect(button('重试上次提交')).toHaveCount(0);
  await page.unroute('**/api/works');
  await api(path + '/practices', { action: 'disable', practiceId: practice.id });
  await page.reload();
  await expect(page.getByText(/做法已不可用/)).toBeVisible();
  await expect(start).toBeDisabled();
  await expect(material).toContainText('场地报价');
  await expect(material.getByRole('checkbox')).toBeChecked();
  await button('移除做法').click();
  await expect(page.locator('#instruction')).toHaveValue('整理报价');
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByRole('group', { name: '本次文字材料' })).toContainText('场地报价');
});

for (const width of [1280, 1440]) {
  test('save, choose, remove, rate and stop one scoped practice at ' + width, async ({ page, studio }, info) => {
    const { api, button, create, open, origin } = studio;
    const method = '每项结论附依据';
    const edit = page.locator('#revision');
    const writes = [];
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
    const source = await create('第一期研发周报', '研发');
    const second = await create('第二期研发周报', '研发');
    const poster = await create('春日海报', '宣传');
    page.on('request', (r) => {
      if (r.method() === 'POST') writes.push(r.postDataJSON());
    });
    await page.goto(origin);
    await page.locator('#instruction').fill('保存我的新工作草稿');
    await open(source);
    await button('下次也这样做').click({ timeout: 4000 });
    const field = page.getByLabel('保存一句做法', { exact: true });
    await field.fill(method);
    await expect(button('保存做法')).toBeEnabled();
    expect(writes).toHaveLength(0);
    await page.route('**/practices', (r) => r.abort(), { times: 1 });
    await button('保存做法').click();
    await expect(page.getByText(/保存失败/)).toBeVisible();
    await expect(field).toHaveValue(method);
    await button('保存做法').click();
    await button('用这条做法新建').click();
    await expect(page.locator('#instruction')).toHaveValue('保存我的新工作草稿');
    await expect(page.getByText(method, { exact: true })).toBeVisible();
    expect(writes).toHaveLength(2);
    await button('移除做法').click();
    await open(source);
    await button('下次也这样做').click();
    await button('用这条做法新建').click();
    await expect(page.getByText(method, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText(method, { exact: true })).toBeVisible();
    await button('开始演示').click();
    await expect(button('有用')).toBeVisible();
    const { project } = await api(
      '/works/' + new URL(page.url()).searchParams.get('work') + '/organization',
    );
    expect(project).toBe('研发');
    await open(poster);
    await button('继续修改').click();
    await button('参考已有做法').click();
    await expect(page.getByText(/没有可用的做法/)).toBeVisible();
    await expect(page.getByText(method, { exact: true })).toHaveCount(0);
    await open(second);
    await button('继续修改').click();
    await edit.fill('把结论放前面');
    await button('参考已有做法').click();
    await button('仅本次引用').click();
    await button('移除做法').click();
    await expect(edit).toHaveValue('把结论放前面');
    await button('参考已有做法').click();
    await button('仅本次引用').click();
    await page.screenshot({ path: info.outputPath('selected.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(writes).toHaveLength(3);
    await edit.press('Control+Enter');
    await button('有用').click();
    await expect(page.getByText('演示只记录引用，不代表做法有效。', { exact: true })).toBeVisible();
    await expect(button('有用')).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(button('有用')).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: info.outputPath('feedback.png') });
    await open(source);
    await button('下次也这样做').click();
    const reuse = button('用这条做法新建');
    const disable = button('停用');
    await expect(disable).toBeVisible();
    const a = await reuse.boundingBox();
    const b = await disable.boundingBox();
    expect(Math.max(b.x - a.x - a.width, b.y - a.y - a.height)).toBeGreaterThanOrEqual(12);
    const color = (control) => control.evaluate((node) => getComputedStyle(node).color);
    expect(await color(disable)).not.toBe(await color(reuse));
    await page.screenshot({ path: info.outputPath('source.png') });
    await button('停用').click();
    await expect(page.getByText('已停用，已有成果保留。')).toBeVisible();
    await open(second);
    await button('继续修改').click();
    await button('参考已有做法').click();
    await expect(page.getByText(/没有可用的做法/)).toBeVisible();
    expect(writes.filter((x) => x.practiceId && x.instruction)).toHaveLength(2);
  });
}
