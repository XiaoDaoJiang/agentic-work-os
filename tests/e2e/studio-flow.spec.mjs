import { expect, test } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestService } from '../../tools/test-service.mjs';

const goal = '请给虚构的公园写一份周末活动计划。';
const draft = '为雨天增加绘本角。';

test('an unsent draft survives refresh and going back from another work', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-studio-flow-')));
  try {
    await page.goto(service.origin);
    const composer = page.getByRole('textbox', { name: '你想完成什么？' });
    await composer.fill(goal);
    await expect(page.getByRole('button', { name: '开始演示' })).toBeEnabled();
    await composer.press('Control+Enter');
    await expect(page.getByRole('heading', { name: goal })).toBeVisible();
    await page.getByRole('link', { name: '新工作' }).click();
    await composer.fill(draft);
    await page.goBack();
    await expect(page.getByRole('heading', { name: goal })).toBeVisible();
    await page.goForward();
    await expect(composer).toHaveValue(draft);
    await page.reload();
    await expect(composer).toHaveValue(draft);
    await expect(page.getByRole('button', { name: '演示', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const list = await (await page.request.get(service.origin + '/api/works')).json();
    expect(list.works.map((work) => work.title)).toEqual([goal]);
  } finally {
    await page.close();
    await service.stop();
  }
});

test('a lost create response can be retried after a local service restart', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'workos-studio-flow-'));
  let service = await startTestService(directory);
  const submissions = [];
  let created;
  await page.route('**/api/works', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    submissions.push(route.request().postDataJSON());
    if (submissions.length !== 1) return route.continue();
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    created = await response.json();
    await route.abort();
  });
  try {
    await page.goto(service.origin);
    const composer = page.getByRole('textbox', { name: '你想完成什么？' });
    await composer.fill(goal);
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    const port = Number(new URL(service.origin).port);
    await service.stop();
    service = await startTestService(directory, port);
    await page.reload();
    await expect(composer).toHaveValue(goal);
    expect(submissions).toHaveLength(1);
    await composer.fill(draft);
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('heading', { name: draft })).toBeVisible();
    await page.getByRole('link', { name: '新工作' }).click();
    await page.getByRole('button', { name: '重试上次提交' }).click();
    await expect(page.getByRole('heading', { name: goal })).toBeVisible();
    expect(new URL(page.url()).searchParams.get('work')).toBe(created.work.id);
    expect(submissions).toHaveLength(3);
    expect(submissions[1].requestId).not.toBe(submissions[0].requestId);
    expect(submissions[2]).toEqual(submissions[0]);
    const list = await (await page.request.get(service.origin + '/api/works')).json();
    expect(list.works.map((work) => work.title).sort()).toEqual([draft, goal].sort());
    await page.getByRole('link', { name: '新工作' }).click();
    await expect(composer).toHaveValue('');
  } finally {
    await page.close();
    await service.stop();
  }
});

test('a late write does not take over a page the user left and reopened', async ({ page }) => {
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-studio-flow-')));
  const { promise: sent, resolve: markSent } = Promise.withResolvers();
  const { promise: deliver, resolve: sendResponse } = Promise.withResolvers();
  try {
    await page.goto(service.origin);
    const composer = page.getByRole('textbox', { name: '你想完成什么？' });
    const start = page.getByRole('button', { name: '开始演示' });
    await composer.fill(goal);
    await start.click();
    await expect(page.getByRole('button', { name: '确认演示' })).toBeVisible({ timeout: 10_000 });
    await page.getByRole('link', { name: '新工作' }).click();
    await page.route('**/api/works', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const response = await route.fetch();
      markSent();
      await deliver;
      await route.fulfill({ response });
    });
    await composer.fill(draft);
    await start.click();
    await sent;
    await page.goBack();
    await expect(page.getByRole('heading', { name: goal })).toBeVisible();
    await page.goForward();
    await expect(composer).toHaveValue(draft);
    sendResponse();
    await expect(composer).toHaveValue('');
    await expect(page.getByRole('link', { name: draft })).toBeVisible();
    expect(new URL(page.url()).search).toBe('');
  } finally {
    sendResponse();
    await page.close();
    await service.stop();
  }
});

test('damaged or unwritable tab storage still lets the page edit and retry', async ({ page }) => {
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-studio-flow-')));
  const submissions = [];
  try {
    await page.addInitScript(() => {
      sessionStorage.setItem('workos:studio:draft', '{"instruction":42}');
      sessionStorage.setItem('workos:studio:revisions', '{invalid');
      sessionStorage.setItem('workos:studio:submissions', '{"create":{"requestId":"corrupt","data":null}}');
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('workos:studio:'))
          throw new DOMException('Storage disabled', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
    });
    await page.route('**/api/works', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      submissions.push(route.request().postDataJSON());
      if (submissions.length === 1) return route.abort();
      await route.continue();
    });
    await page.goto(service.origin);
    const composer = page.getByRole('textbox', { name: '你想完成什么？' });
    await expect(composer).toHaveValue('');
    await composer.fill(goal);
    await page.getByRole('button', { name: '开始演示' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(composer).toHaveValue(goal);
    await page.getByRole('button', { name: '重试上次提交' }).click();
    await expect(page.getByRole('heading', { name: goal })).toBeVisible();
    expect(submissions).toHaveLength(2);
    expect(submissions[1]).toEqual(submissions[0]);
  } finally {
    await page.close();
    await service.stop();
  }
});
