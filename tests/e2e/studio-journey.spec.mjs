import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestService } from '../../tools/test-service.mjs';
import { codexProfile } from '../../apps/server/dist/codex-adapter.js';
import { Store } from '../../apps/server/dist/store.js';
import { WorkStore } from '../../apps/server/dist/work-store.js';

const demoReady = { timeout: 10_000 };

test('old attempts keep their own driver label when the latest driver is unavailable', async ({ page }) => {
  const root = mkdtempSync(join(tmpdir(), 'workos-labels-'));
  const store = new Store(join(root, 'workos.sqlite'));
  const records = new WorkStore(store);
  const work = records.create(randomUUID(), { mode: 'codex', instruction: '历史工作' }, '{}');
  const project = store.createTask({ goal: '历史目录', workspace_mode: 'local', repository_path: root });
  function save(taskId, profileId, key = randomUUID()) {
    const { run } = store.startRealRun(taskId, key, { profile_id: profileId, workspace_path: root });
    return store.finishRealRun(run.id, 'failed', 'agent_nonzero', { resource_state: 'safe' }, true);
  }
  const first = save(work.task_id, codexProfile.id, work.operation_id);
  records.complete(work);
  const next = records.addRequest(randomUUID(), work.task_id, 'revise', first.id, '{}');
  save(work.task_id, 'unavailable-driver', next.operation_id);
  records.complete(next);
  const code = save(project.id, 'unavailable-driver');
  store.close();
  const app = await startTestService(root);
  try {
    await page.goto(app.origin + '/?work=' + work.task_id);
    const badge = page.locator('.mode-flag');
    const latest = page.getByRole('link', { name: /历史工作/ }).first();
    await expect(badge).toHaveText('本机执行');
    await expect(latest).toContainText('本机执行');
    await page.getByRole('button', { name: '交接与轨迹' }).press('Enter');
    await expect(page.getByRole('dialog', { name: '交接与轨迹' })).toContainText('本机执行 · 第 2 次');
    await expect(page.getByRole('dialog', { name: '交接与轨迹' })).toContainText('恢复对应的本机配置');
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: /第 1 次/ }).press('Enter');
    await expect(badge).toHaveText('本机 Codex');
    await expect(latest).toContainText('本机执行');
    await page.goto(app.origin + '/#task=' + project.id + '&run=' + code.id);
    await expect(page.getByTestId('current-phase')).toContainText('本机执行');
    await expect(page.getByRole('link', { name: /历史目录/ }).first()).toContainText('本机执行');
  } finally {
    await page.close();
    await app.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('a one-line work reopens with its original result, revision, and archive decision', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'workos-studio-'));
  const service = await startTestService(directory);
  const goal = '请为楼下的植物交换日写一则活动提醒。';
  const revision = '再增加一个下雨时的备用方案。';
  try {
    await page.goto(service.origin);
    await page.getByRole('textbox', { name: '你想完成什么？' }).fill(goal);
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('heading', { name: goal })).toBeVisible();
    await expect(page.getByRole('button', { name: '确认演示' })).toBeEnabled(demoReady);
    const workUrl = page.url();
    const revise = page.getByRole('button', { name: '继续修改' });
    const editor = page.getByRole('textbox', { name: '这次想改什么？' });
    await revise.click();
    await expect(editor).toHaveAccessibleDescription(/保留.*新的一版/);
    await expect(editor).not.toHaveAccessibleDescription(/退回/);
    await expect(revise).toHaveCount(0);
    await expect(page.getByRole('button', { name: '确认演示' })).toHaveCount(0);
    await editor.fill(revision);
    await page.getByRole('button', { name: '收起' }).click();
    await expect(revise).toBeFocused();
    await revise.press('Enter');
    await expect(editor).toHaveValue(revision);
    await page.getByRole('button', { name: '开始修改（演示）' }).click();
    await expect(page.getByText(revision, { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /第 1 次/ })).toContainText('已保留');
    await page.getByRole('button', { name: '确认演示' }).click();
    await expect(page.getByText('演示已确认', { exact: true }).first()).toBeVisible();
    await revise.click();
    await expect(editor).toHaveAccessibleDescription(/保留.*确认/);
    await expect(editor).not.toHaveAccessibleDescription(/退回/);
    await editor.press('Escape');
    await expect(revise).toBeFocused();
    await page.getByText('下载', { exact: true }).click();
    const saved = page.waitForEvent('download');
    await page.getByRole('button', { name: '完整结果（JSON）' }).click();
    const result = JSON.parse(readFileSync(await (await saved).path(), 'utf8'));
    expect(result.summary).toEqual(expect.any(String));
    expect(result.outputs).toEqual(expect.any(Array));
    await page.getByRole('button', { name: '归档', exact: true }).click();
    await page.reload();
    await expect(page.getByRole('button', { name: '移出归档' })).toBeVisible();
    await page.getByRole('navigation', { name: '工作分类' }).getByRole('link', { name: '已归档' }).click();
    await page.getByRole('link', { name: goal }).click();
    await page.getByRole('link', { name: '第 1 次', exact: false }).click();
    await page.getByText('工作要求', { exact: true }).click();
    await expect(page.getByText(goal, { exact: true }).last()).toBeVisible();
    await expect(page.getByRole('link', { name: /第 1 次/ })).toContainText('已保留');
    await expect(page.getByRole('main')).not.toContainText('已退回');
    await expect(page.getByRole('button', { name: '继续修改' })).toHaveCount(0);
    await page.goto(workUrl);
    await expect(page.getByText(revision, { exact: true })).toBeVisible();
  } finally {
    await page.close();
    await service.stop();
  }
});

test('archiving an undecided demo keeps its result without asking for a decision', async ({ page }) => {
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-archive-')));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const goal = '准备换书会';
  try {
    await page.goto(service.origin);
    await page.getByRole('textbox', { name: '你想完成什么？' }).fill(goal);
    await button('开始演示').click();
    await expect(button('确认演示')).toBeEnabled(demoReady);
    await expect(page.getByRole('main')).toContainText('等你确认');
    await button('归档').click();
    await expect(button('移出归档')).toBeEnabled();
    await expect(button('下载')).toBeEnabled();
    await expect(button('确认演示')).toHaveCount(0);
    await expect(page.getByRole('main')).not.toContainText(/等你确认|演示已确认/);
    await expect(page.getByRole('link', { name: /第 1 次/ })).toContainText('未确认');
    await page.getByRole('link', { name: '已归档', exact: true }).click();
    const archived = page.getByRole('link', { name: new RegExp(goal) });
    await expect(archived).toContainText('未确认');
    await archived.click();
    await button('移出归档').click();
    await expect(button('确认演示')).toBeEnabled();
    await expect(page.getByRole('main')).toContainText('等你确认');
    await expect(page.getByRole('link', { name: /第 2 次/ })).toHaveCount(0);
  } finally {
    await page.close();
    await service.stop();
  }
});

test('examples are previews, edited examples are custom work, and retries preserve the request', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-studio-mobile-')));
  const attempts = [];
  await page.route('**/api/works', async (route) => {
    if (route.request().method() === 'POST') {
      attempts.push(route.request().postDataJSON());
      if (attempts.length === 1) {
        await route.abort('failed');
        return;
      }
    }
    await route.continue();
  });
  try {
    const { examples } = await (await page.request.get(`${service.origin}/api/works`)).json();
    await page.goto(service.origin);
    await page.getByRole('button', { name: examples[0].title, exact: false }).click();
    const input = page.getByRole('textbox', { name: '你想完成什么？' });
    await expect(input).toHaveValue(examples[0].instruction);
    expect(attempts).toHaveLength(0);
    await input.fill(`${examples[0].instruction} 请用更简洁的语言。`);
    await expect(input).toHaveAccessibleDescription(/行动卡/);
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('alert')).toBeInViewport();
    await expect(input).toHaveValue(`${examples[0].instruction} 请用更简洁的语言。`);
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('button', { name: '确认演示' })).toBeEnabled(demoReady);
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toEqual(attempts[1]);
    expect(attempts[0]).not.toHaveProperty('exampleId');
    expect(attempts[0].mode).toBe('demo');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.getByRole('navigation', { name: '工作分类' }).getByRole('link', { name: '新工作' }).click();
    await expect(input).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('button', { name: '确认演示' })).toBeEnabled(demoReady);
  } finally {
    await page.close();
    await service.stop();
  }
});
