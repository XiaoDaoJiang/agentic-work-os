import { expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestService } from '../../tools/test-service.mjs';

const enabled =
  process.platform === 'win32' &&
  process.env.WORKOS_TEST_LOCAL_CODEX === '1' &&
  process.env.WORKOS_G1_EVIDENCE &&
  process.env.WORKOS_G2_EVIDENCE;
test.skip(!enabled, 'Requires explicit disposable Codex verification');

test('a local attachment is read and only the resulting file is delivered', async ({ page }) => {
  test.setTimeout(12 * 60_000);
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-local-material-')));
  const button = (name) => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(service.origin);
    await button('本机 Codex').click({ timeout: 30000 });
    await page
      .locator('#instruction')
      .fill(
        '请读取本次附带的 note.txt，把地点和时间按“地点 时间”写在一行，保存为 place.txt。只交这一个文件，不要复制原材料。',
      );
    await page
      .locator('input[type=file]')
      .setInputFiles({
        name: 'note.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('虚构的读书会\n地点：紫竹厅\n时间：14:25\n'),
      });
    await expect(button('移除 note.txt')).toBeVisible();
    await button('开始工作').click();
    await expect(button('验收成果')).toBeEnabled({ timeout: 6 * 60_000 });
    await button('place.txt').click();
    await expect(page.locator('.result-body')).toContainText('紫竹厅 14:25');
    await button('验收成果').click();
    await button('下载').click({ timeout: 180000 });
    const save = page.waitForEvent('download', { timeout: 180000 });
    await button('完整结果（JSON）').click();
    const { outputs } = JSON.parse(readFileSync(await (await save).path(), 'utf8'));
    expect(outputs.map((file) => file.name)).toEqual(['place.txt']);
    expect(Buffer.from(outputs[0].base64, 'base64').toString('utf8').trim()).toBe('紫竹厅 14:25');
  } finally {
    await service.stop();
  }
});

test('local Codex produces a summary, then revises a file and retains it through cleanup and restart', async ({
  page,
}, info) => {
  test.setTimeout(25 * 60_000);
  const dir = mkdtempSync(join(tmpdir(), 'workos-studio-codex-'));
  let service = await startTestService(dir);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const result = page.locator('.result-body');

  async function waitForResult() {
    await expect(button('验收成果')).toBeEnabled({ timeout: 5 * 60_000 });
    await expect(page.getByRole('heading', { name: '工作进展' })).toBeVisible();
    await expect(page.getByText('已保存本次成果', { exact: true })).toBeVisible();
  }
  async function revise(instruction, number) {
    await button('继续修改').click();
    await page.getByRole('textbox', { name: '这次想改什么？' }).fill(instruction);
    await button('开始修改').click();
    await expect(page.getByRole('link', { name: new RegExp('第 ' + number + ' 次') })).toBeVisible({
      timeout: 120000,
    });
    await waitForResult();
  }
  try {
    await page.goto(service.origin);
    await expect(button('演示')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('本机 Codex')).toBeEnabled({ timeout: 30000 });
    await button('本机 Codex').click();
    await page
      .getByRole('textbox', { name: '你想完成什么？' })
      .fill(
        '为虚构读书会准备周六计划。第一版只需原样回复「周六上午散步，下午读书。」不要创建文件。后续修改按新要求执行。',
      );
    await button('开始工作').click();
    await expect(page.getByRole('link', { name: /第 1 次/ })).toBeVisible({ timeout: 90000 });
    await waitForResult();
    await expect(result).toContainText('周六上午散步，下午读书');
    await expect(page.getByRole('group', { name: '成果文件' })).toHaveCount(0);
    const workUrl = page.url();
    await page.screenshot({ path: info.outputPath('answer.png'), fullPage: true });
    await revise('请将上次的这句计划原样写入 plan.txt，文件只含这句话。简短回复已保存，不再重复内容。', 2);
    await button('plan.txt').click();
    await expect(result).toContainText('周六上午散步，下午读书');
    await revise('保留 plan.txt 原来的文字，在末尾另起一行追加「傍晚交换书签。」只修改这一个文件。', 3);
    await button('plan.txt').click();
    await expect(result).toContainText('周六上午散步，下午读书');
    await expect(result).toContainText('傍晚交换书签');
    await button('验收成果').click();
    await expect(button('清理本地副本')).toBeVisible({ timeout: 180000 });
    await button('清理本地副本').click();
    await button('确认清理').click();
    await expect(button('清理本地副本')).not.toBeVisible({ timeout: 180000 });
    await button('归档').click();
    await expect(button('移出归档')).toBeVisible({ timeout: 30000 });
    await page.goto('about:blank');
    const port = Number(new URL(service.origin).port);
    await service.stop();
    service = await startTestService(dir, port);
    await page.goto(workUrl);
    await expect(button('移出归档')).toBeVisible({ timeout: 30000 });
    await button('plan.txt').click();
    await expect(result).toContainText('傍晚交换书签');
    await page.screenshot({ path: info.outputPath('archive.png'), fullPage: true });
    await button('下载').click();
    const save = page.waitForEvent('download', { timeout: 180000 });
    await button('完整结果（JSON）').click();
    const data = JSON.parse(readFileSync(await (await save).path(), 'utf8'));
    const file = data.outputs.find((item) => item.name === 'plan.txt');
    expect(Buffer.from(file.base64, 'base64').toString('utf8').trim().replaceAll('\r', '')).toBe(
      '周六上午散步，下午读书。\n傍晚交换书签。',
    );
    await page.getByRole('link', { name: /第 2 次/ }).click();
    await button('plan.txt').click();
    await expect(result).not.toContainText('傍晚交换书签');
    await expect(button('验收成果')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
    await service.stop();
  }
});

test('a mixed brief delivers an original illustration and a plan with checkable totals', async ({
  page,
}, info) => {
  test.setTimeout(12 * 60_000);
  const service = await startTestService(mkdtempSync(join(tmpdir(), 'workos-studio-art-')));
  const button = (name) => page.getByRole('button', { name, exact: true });
  try {
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto(service.origin);
    await expect(button('本机 Codex')).toBeEnabled({ timeout: 30000 });
    await button('本机 Codex').click();
    const brief = [
      '给虚构的「星光放映夜」设计海报和周末执行方案。请实际写出两个独立文件，用中文简要总结。',
      'poster.svg：用基本图形、路径和文字直接画出所有元素。禁止任何引用，包括在同一文件内用 <use>、href 或 src 复用元素。原创竖版矢量海报，题名为星光放映夜。用深蓝夜空、橙色放映机、星光和彩色山峦构图。文字可读，所有内容在画布内。纯 SVG，不用脚本、外链、图片和字体文件。',
      'plan.md：社区两场试映分别有 18 人和 24 人，每场上限 30 人。计算合计观众和总上座率，须用阿拉伯数字和百分号。列出两场的进场、播放、退场和雨天安排，说明如何验证模拟观察。所有数据为虚构，不联网、不预订、不提交。',
    ].join('\n');
    await page.getByRole('textbox', { name: '你想完成什么？' }).fill(brief);
    await button('开始工作').click();
    await expect(button('验收成果')).toBeVisible({ timeout: 6 * 60_000 });
    const poster = page.getByRole('img', { name: 'poster.svg' });
    await expect.poll(() => poster.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    await page.screenshot({ path: info.outputPath('film-night.png'), fullPage: true });
    await button('plan.md').click();
    const plan = page.locator('.result-body');
    await expect(plan).toContainText('42');
    await expect(plan).toContainText('70%');
    await expect(plan).toContainText('雨');
    await page.screenshot({ path: info.outputPath('plan.png'), fullPage: true });
    await button('验收成果').click();
    await expect(button('下载')).toBeEnabled({ timeout: 180000 });
    await button('下载').click();
    const save = page.waitForEvent('download', { timeout: 180000 });
    await button('完整结果（JSON）').click();
    const data = JSON.parse(readFileSync(await (await save).path(), 'utf8'));
    expect(data.outputs.map((item) => item.name).sort()).toEqual(['plan.md', 'poster.svg']);
    for (const item of data.outputs) {
      const text = Buffer.from(item.base64, 'base64').toString('utf8');
      if (item.name === 'poster.svg') {
        expect(text).toContain('星光放映夜');
        expect(text.replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(
          /<script|<foreignObject|\son\w+=|(?:href|src)=|https?:/i,
        );
      } else {
        expect(text).toContain('42');
        expect(text).toContain('70%');
      }
      writeFileSync(info.outputPath(item.name), text);
    }
  } finally {
    await page.close();
    await service.stop();
  }
});
