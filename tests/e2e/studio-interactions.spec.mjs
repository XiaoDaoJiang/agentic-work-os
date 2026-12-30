import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '../../apps/server/dist/app.js';
import { codexInvocation } from '../../apps/server/dist/codex-adapter.js';
import { WorkStore } from '../../apps/server/dist/work-store.js';

for (const width of [1440, 1280]) {
  test(
    'Codex fixture routes independent answers and declines without using the delivery endpoint at ' + width,
    async ({ page }, info) => {
      const dir = mkdtempSync(join(tmpdir(), 'workos-native-dialogue-'));
      const app = await createApplication({
        databasePath: join(dir, 'work.sqlite'),
        staticDir: resolve('apps/web/dist'),
        port: 0,
      });
      const task = new WorkStore(app.store).create(
        randomUUID(),
        { mode: 'codex', instruction: '为社区换书会准备邀请函' },
        '{}',
      );
      const channel = randomUUID();
      const { run } = app.store.startRealRun(task.task_id, task.operation_id, { runtime_id: channel });
      await app.interactions.open(task.task_id, run.id, channel);
      const command = codexInvocation(
        dir,
        'synthetic',
        'questions',
        resolve('apps/server/test/fixtures/codex-app-server.mjs'),
        'inline',
        channel,
      );
      const child = spawn(command.program, command.argv, {
        cwd: dir,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let text = '';
      child.stdout.on('data', (data) => {
        text += data;
      });
      child.stderr.on('data', (data) => {
        text += data;
      });
      const closed = once(child, 'close');
      try {
        const responses = [];
        page.on('request', (request) => {
          if (request.method() === 'POST') responses.push(new URL(request.url()).pathname);
        });
        const url = '/api/works/' + task.task_id + '/respond';
        const blocked = await page.request.post(app.origin + url, { data: { runId: run.id } });
        expect(blocked.status()).toBe(403);
        await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
        await page.goto(app.origin + '/?work=' + task.task_id);
        const site = page.getByRole('combobox', { name: '雨天去哪里？' });
        await expect(site).toBeVisible({ timeout: 5000 });
        const sidebar = page.getByRole('navigation', { name: '工作记录' });
        await expect(sidebar).toContainText('等我回答', { timeout: 4500 });
        await expect(sidebar).toContainText('等我授权');
        const workList = await (await page.request.get(app.origin + '/api/works')).json();
        expect(JSON.stringify(workList)).not.toMatch(/雨天去哪里|unrelated-path|最多多少字/);
        await page.getByRole('button', { name: /待我处理/ }).click();
        await expect(page.getByRole('dialog', { name: '查找工作' })).toContainText('等我回答');
        await page.keyboard.press('Escape');
        await expect(page.getByText('无需等待此答复', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: '停止工作' })).toBeVisible();
        await expect(page.getByRole('button', { name: '验收成果' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: /允许|同意/ })).toHaveCount(0);
        expect(responses).toHaveLength(0);
        await page.screenshot({ path: info.outputPath('questions.png'), fullPage: true });
        await site.selectOption('室内');
        const time = page.getByRole('textbox', { name: '几点开始？' });
        const timeAnswer = '周六晚上七点';
        await time.fill(timeAnswer);
        const count = page.getByRole('textbox', { name: '最多多少字？' });
        await count.fill('100');
        if (width === 1280) {
          await page.route('**/respond', (route) => route.abort('connectionreset'), { times: 1 });
          await count.press('Enter');
          await expect(page.getByText(/未确认送达/)).toBeVisible();
          await expect(count).toHaveValue('100');
        }
        const submitted = Promise.withResolvers();
        const release = Promise.withResolvers();
        await page.route(
          '**/respond',
          async (route) => {
            submitted.resolve();
            await release.promise;
            await route.continue();
          },
          { times: 1 },
        );
        await count.press('Enter');
        await submitted.promise;
        await time.focus();
        release.resolve();
        await expect(page.getByText('已收到答复', { exact: true })).toBeVisible();
        await expect(time).toBeFocused();
        await expect(time).toHaveValue(timeAnswer);
        await expect(page.locator('body')).not.toContainText('unrelated-path');
        await page.getByRole('button', { name: '拒绝这次请求' }).click();
        await expect(page.getByText('已确认拒绝', { exact: true })).toBeVisible();
        await page.screenshot({ path: info.outputPath('receipts.png'), fullPage: true });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await page.evaluate(() => Object.values(sessionStorage).join(' '))).not.toContain(timeAnswer);
        await time.press('Enter');
        const [exit] = await closed;
        expect(exit, text).toBe(0);
        expect(responses).toEqual(width === 1280 ? [url, url, url, url] : [url, url, url]);
        const rpc = readFileSync(join(dir, 'rpc.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
        const replies = rpc.filter((r) => ['site', 2, 'approve'].includes(r.id) && r.result);
        expect(replies.map((r) => r.id)).toEqual([2, 'approve', 'site']);
        expect(replies[2].result.answers.when.answers).toEqual([timeAnswer]);
        expect(replies[1].result.decision).toBe('decline');
        const events = app.store.db
          .prepare(
            "SELECT type,payload_json FROM events WHERE run_id=? AND type LIKE 'interaction.%' ORDER BY sequence",
          )
          .all(run.id);
        expect(events.filter((e) => e.type === 'interaction.closed')).toHaveLength(3);
        const logged = JSON.stringify(events) + text;
        expect(logged).not.toContain(timeAnswer);
        expect(logged).not.toMatch(/unrelated-path|雨天去哪里/);
        expect(app.store.getReviewDecision(run.id)).toBeNull();
        expect(app.store.resourceLock().run_id).toBe(run.id);
      } finally {
        app.interactions.close(run.id);
        if (child.exitCode === null && child.signalCode === null) child.kill();
        await closed;
        await page.close();
        await app.close();
      }
    },
  );
}

test('a visitor can try a question and deny permission without starting any work', async ({ page }, info) => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-demo-dialogue-'));
  const app = await createApplication({
    databasePath: join(dir, 'work.sqlite'),
    staticDir: resolve('apps/web/dist'),
    port: 0,
  });
  const posts = [];
  page.on('request', (req) => {
    if (req.method() === 'POST') posts.push(req.url());
  });
  try {
    await page.goto(app.origin);
    const input = page.locator('#instruction');
    await input.fill('原始草稿');
    const open = page.getByRole('button', { name: '试用提问' });
    await open.click({ timeout: 5000 });
    const sample = page.getByRole('region', { name: '提问演示' });
    await expect(sample).toContainText('不调用模型');
    await sample.getByRole('combobox', { name: '雨天去哪里？' }).selectOption('一楼活动室');
    await sample.getByRole('button', { name: '发送答复' }).click();
    await expect(sample).toContainText('已收到答复');
    await sample.getByRole('button', { name: '拒绝这次请求' }).click();
    await expect(sample).toContainText('已确认拒绝');
    await expect(sample).toContainText('演示结束');
    await page.screenshot({ path: info.outputPath('demo.png'), fullPage: true });
    await sample.getByRole('button', { name: '关闭演示' }).click();
    await expect(open).toBeFocused();
    await expect(input).toHaveValue('原始草稿');
    expect(posts).toHaveLength(0);
    expect(app.store.listRuns()).toHaveLength(0);
  } finally {
    await page.close();
    await app.close();
  }
});

for (const width of [1280, 1440]) {
  test('keyboard stays in the demo after answering and denying at ' + width, async ({ page }) => {
    const dir = mkdtempSync(join(tmpdir(), 'workos-demo-focus-'));
    const service = await createApplication({
      databasePath: join(dir, 'demo.sqlite'),
      staticDir: resolve('apps/web/dist'),
      port: 0,
    });
    try {
      await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
      await page.goto(service.origin);
      const input = page.locator('#instruction');
      await input.fill('保留我正在写的草稿');
      const open = page.getByRole('button', { name: '试用提问' });
      const demo = page.getByRole('region', { name: '提问演示' });
      const close = demo.getByRole('button', { name: '关闭演示' });
      const venue = demo.getByRole('combobox', { name: '雨天去哪里？' });
      const send = demo.getByRole('button', { name: '发送答复' });
      const deny = demo.getByRole('button', { name: '拒绝这次请求' });
      for (const first of ['answer', 'deny']) {
        await open.press('Enter');
        await expect(close).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(venue).toBeFocused();
        await venue.selectOption('一楼活动室');
        await page.keyboard.press('Tab');
        await expect(send).toBeFocused();
        if (first === 'answer') {
          await page.keyboard.press('Enter');
          await expect(deny).toBeFocused();
        } else {
          await page.keyboard.press('Tab');
          await expect(deny).toBeFocused();
          await page.keyboard.press('Enter');
          await expect(venue).toBeFocused();
          await expect(venue).toHaveValue('一楼活动室');
          await page.keyboard.press('Tab');
          await expect(send).toBeFocused();
        }
        await page.keyboard.press('Enter');
        await expect(demo).toContainText('演示结束');
        await expect(close).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(demo).toHaveCount(0);
        await expect(open).toBeFocused();
        await expect(input).toHaveValue('保留我正在写的草稿');
      }
      expect(service.store.listRuns()).toHaveLength(0);
    } finally {
      await page.close();
      await service.close();
    }
  });
}
