import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startTestService } from '../../tools/test-service.mjs';

async function prepare(page, app) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [project, title] of [
    ['乙', '评审'],
    ['甲', '账本'],
  ]) {
    await page.goto(app.origin + '/?conversation=new');
    await page.getByLabel('所属项目').fill(project);
    await page.getByText('开始对话', { exact: true }).click();
    await page.getByLabel('对话要求').fill(title);
    await page.getByText('提交演示', { exact: true }).click();
    await expect(page.getByLabel('对话要求')).toHaveValue('');
  }
}

test('并排选段进入目标原光标，核对双方项目后取消再提交', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-transfer-'));
  const app = await startTestService(dir);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepare(page, app);
    await page.getByRole('button', { name: '在旁边打开 乙 · 评审' }).click();
    const a = page.getByRole('region', { name: '甲 · 账本' });
    const b = page.getByRole('region', { name: '乙 · 评审' });
    const draft = b.getByLabel('对话要求');
    await draft.fill('草稿');
    await draft.press('ArrowLeft');
    await a.getByLabel('对话要求').fill('保留');
    const reply = a.getByLabel('第 1 轮回复');
    await reply.press('Control+Home');
    await reply.press('Shift+ArrowRight');
    const gate = Promise.withResolvers();
    await page.route('**/api/conversations', async (route) => {
      if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'quote')
        await gate.promise;
      await route.continue();
    });
    await a.getByRole('button', { name: '引用到 乙 · 评审' }).press('Enter', { timeout: 3000 });
    try {
      await expect(draft).toBeFocused();
      await expect(b.getByText('提交演示', { exact: true })).toBeDisabled({ timeout: 1000 });
    } finally {
      gate.resolve();
    }
    const card = b.getByLabel('草稿引用');
    await expect(card).toContainText('甲 · 账本 · 第 1 轮 · 选段 · 演');
    await expect(card.getByText('删除摘录')).toHaveCount(0);
    await expect(draft).toBeFocused();
    await expect(draft).toHaveJSProperty('selectionStart', 1);
    await expect(draft).toHaveValue('草稿');
    await expect(a.getByLabel('对话要求')).toHaveValue('保留');
    const submit = b.getByText('提交演示', { exact: true });
    await submit.click();
    const dialog = b.getByRole('dialog');
    await expect(dialog).toContainText('甲 · 账本');
    await expect(dialog).toContainText('乙 · 评审');
    await expect(dialog.getByText('演', { exact: true })).toBeVisible();
    await dialog.press('Escape');
    await expect(b.getByLabel('已提交引用')).toHaveCount(0);
    const records = async () =>
      (await (await page.request.get(app.origin + '/api/conversations')).json()).find(
        (c) => c.project === '乙',
      ).turns;
    expect(await records()).toHaveLength(1);
    await submit.click();
    await dialog.getByText('确认提交').click();
    await expect(b.getByLabel('已提交引用')).toBeVisible();
    const [, saved] = await records();
    expect(saved.text).toBe('草稿');
    expect(saved.quotes).toHaveLength(1);
    expect(saved.quotes[0].excerpt).toBe('演');
    expect(Object.keys(saved.quotes[0]).sort()).toEqual(
      [
        'id',
        'turnId',
        'sourceId',
        'version',
        'selectedBy',
        'sourceStatus',
        'start',
        'end',
        'scope',
        'excerpt',
        'targetId',
        'targetTurnId',
      ].sort(),
    );
    await page.reload();
    const savedCard = b.getByLabel('已提交引用');
    await expect(savedCard).toContainText('甲 · 账本');
    const other = await page.context().newPage();
    await other.goto(page.url());
    await expect(other.getByLabel('已提交引用')).toContainText('甲 · 账本');
    await savedCard.getByText('更多', { exact: true }).press('Enter', { timeout: 2000 });
    page.once('dialog', dialog => dialog.accept());
    await savedCard.getByText('删除摘录').press('Enter');
    await expect(savedCard).toContainText('摘录已删除');
    await page.reload();
    await expect(savedCard).toContainText('摘录已删除');
    await expect(other.getByLabel('已提交引用')).toContainText('摘录已删除');
    await other.close();
    await expect(savedCard.getByText('删除摘录')).toHaveCount(0);
    expect((await records())[1].quotes[0].excerpt).toBeUndefined();
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('搜索其他项目加入整条回复，提交后往返定位', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-transfer-'));
  const app = await startTestService(dir);
  try {
    await page.setViewportSize({ width: 754, height: 900 });
    await prepare(page, app);

    await page.getByText('搜索其他会话').press('Enter', { timeout: 2000 });
    const search = page.getByLabel('搜索项目或会话');
    await search.fill('乙');
    await search.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('草稿引用')).toContainText('整条回复');
    await page.getByLabel('对话要求').fill('判断');
    await page.getByText('提交演示', { exact: true }).click();
    await page.getByText('确认提交').click();
    await page.getByLabel('已提交引用').getByText('定位原文').click();
    await expect(page.getByRole('region', { name: '甲 · 账本' })).toBeVisible();

    await expect(page.getByLabel('第 1 轮回复')).toBeFocused();
    await page.getByText('查看乙 · 评审第 2 轮引用').click();
    await expect(page.getByLabel('已提交引用').locator('summary')).toBeFocused();
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('并排核对整轮和查询入口，每次按轮取材后可撤销', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'awos-round-'));
  const app = await startTestService(dir);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepare(page, app);
    await page.getByLabel('演示成果').selectOption('multiple', { timeout: 2500 });
    await page.getByLabel('对话要求').fill('第二轮核价');
    await page.getByText('提交演示', { exact: true }).click();
    await page.getByRole('button', { name: '在旁边打开 乙 · 评审' }).click();
    const a = page.getByRole('region', { name: '甲 · 账本' });
    const b = page.getByRole('region', { name: '乙 · 评审' });
    const round = a.locator('article').nth(1);
    const second = round.getByLabel('第 2 轮第 2 条回复');
    await second.press('Control+End');
    await second.press('Shift+ArrowLeft');
    await expect(second).toHaveJSProperty('selectionStart',7);
    await round.getByText('引用选段',{exact:true}).click();
    await expect(a.getByLabel('草稿引用')).toContainText('选段 · 核');
    await a.getByLabel('草稿引用').getByText('定位原文').click();
    await expect(second).toBeFocused();
    await round.getByText('更多引用范围').press('Enter');
    await expect(round).toContainText('回复 2：演示 · 已复核');
    await round.getByText('整轮引用到 乙 · 评审').press('Enter');
    await expect(b.getByLabel('草稿引用')).toContainText('一轮对话');
    await round.getByText('查询入口到 乙 · 评审').click();
    await b.getByLabel('对话要求').fill('查看');
    await b.getByText('提交演示', { exact: true }).click();
    await expect(b.getByRole('dialog')).toContainText('回复 2：演示 · 已复核');
    await b.getByText('确认提交').click();
    await b.getByLabel('已提交引用').getByText(/整条会话 · 按需查询/).click();
    await b.getByText('取材并留存').click();
    await expect(b.getByLabel('已提交引用')).toHaveCount(3);
    await b.getByText('撤销查询入口').click();
    await expect(b.getByText('查询入口已撤销')).toBeVisible();
    await expect(b.getByText('取材并留存')).toHaveCount(0);
    await round.getByText('更多引用范围').click();
    await b.getByText('轮次图', { exact: true }).press('Enter');
    const graph = b.getByRole('region', { name: '轮次图' });
    const reads = graph.getByText(/第 2 轮 → 第 2 轮 · 一轮对话/);
    await expect(reads).toHaveCount(2);
    await reads.last().click();
    await graph.getByRole('button', { name: '来源 · 定位到第 2 轮' }).click();
    await expect(round.getByText('更多引用范围')).toBeFocused();
    await expect(round.locator('details').getByText(/回复 2：演示 · 已复核/)).toBeVisible();
  } finally {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
