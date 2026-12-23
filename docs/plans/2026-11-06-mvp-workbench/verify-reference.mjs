// Local design simulation checks; no product service, repository writes or model calls.
import { chromium, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const output = resolve('.scratch/mvp-workbench');
mkdirSync(output, { recursive: true });
const url = new URL('./reference.html', import.meta.url).href;
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined, headless: true });
const results = [];
async function check(name, work) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(url);
    await work(page);
    expect(errors).toEqual([]);
    results.push({ name, passed: true });
  } catch (error) {
    results.push({ name, passed: false, error: error.message });
  } finally { await page.close(); }
}
try {
  await check('waiting review blocks another attempt across task filters', async page => {
    await expect(page.locator('#start-run')).toBeDisabled();
    await page.locator('#repo').selectOption({ label: 'local-tools' });
    await page.locator('[data-task="task-2"]').click();
    await expect(page.locator('#start-run')).toBeDisabled();
    await expect(page.locator('#resource')).toContainText(/审核|活动/);
  });
  await check('mock is labelled and has no real verification or seal output', async page => {
    await page.locator('#scene').selectOption('mock');
    await expect(page.locator('.task-meta')).not.toContainText('真实模式');
    await page.locator('[data-view="output"]').click();
    await expect(page.locator('#pane')).not.toContainText('保存同 Run 的封存证据');
    await expect(page.locator('#accept')).toBeDisabled();
    await page.locator('[data-phase="prepare"]').click();
    await expect(page.locator('#stage-card')).not.toContainText('工作副本已分配');
    await page.locator('[data-phase="agent"]').click();
    await expect(page.locator('#stage-card')).not.toContainText('Agent 阶段已退出');
  });
  await check('cancel request retains lock until explicit simulated confirmation', async page => {
    await page.locator('#scene').selectOption('running');
    await page.locator('#cancel-run').click();
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
    await expect(page.locator('#next-step')).toContainText('仍为 running');
    await expect(page.locator('#resource')).toContainText('占用');
    await expect(page.locator('#start-run')).toBeDisabled();
    await page.locator('#advance').click();
    await expect(page.locator('.task-meta')).toContainText('已确认取消');
    await expect(page.locator('#start-run')).toBeEnabled();
  });
  await check('failed verification remains failed after accepting the sample', async page => {
    await page.locator('#scene').selectOption('failed');
    await page.locator('#accept').click();
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
    await page.locator('[data-view="verification"]').click();
    await expect(page.locator('#pane')).toContainText('失败');
    await expect(page.locator('#review-card')).toContainText('已接受');
    await page.locator('#scene').selectOption('damaged');
    await expect(page.locator('#preview-delivery')).toBeDisabled();
    await expect(page.locator('#pane')).toContainText('历史接受没有被改写');
  });
  await check('stage and evidence navigation preserves keyboard focus and run identity', async page => {
    await page.locator('[data-phase="test"]').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-phase="test"]')).toBeFocused();
    await expect(page.locator('#run-id')).toHaveText('run-3');
    await page.locator('[data-view="changes"]').click();
    const raw = page.getByRole('button', { name: '完整原始 Diff', exact: true });
    await raw.click();
    await expect(raw).toBeFocused();
    await expect(page.locator('#diff-code')).toContainText('diff --git a/src/history.ts');
    await expect(page.locator('#diff-code')).toContainText('diff --git a/tests/history.test.ts');
    await page.locator('[data-view="output"]').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('[data-view="output"]')).toBeFocused();
    await page.locator('#attempt').focus();
    await page.locator('#attempt').selectOption('run-2');
    await expect(page.locator('#attempt')).toBeFocused();
    await expect(page.locator('h1')).toHaveText('避免历史请求覆盖当前运行');
    await page.reload();
    await expect(page.locator('#run-id')).toHaveText('run-2');
  });
  await check('unsaved edit stay, discard and save preserve frozen input', async page => {
    const original = await page.locator('h1').textContent();
    await page.locator('#edit-task').click();
    await page.locator('#goal').fill('尚未保存的下一次任务');
    await page.locator('#close-editor').click();
    await page.locator('#stay').click();
    await expect(page.locator('#goal')).toHaveValue('尚未保存的下一次任务');
    await page.locator('#close-editor').click();
    await page.locator('#discard').click();
    await expect(page.locator('#editor')).not.toBeVisible();
    await expect(page.locator('#edit-task')).toBeFocused();
    await page.locator('#edit-task').click();
    await expect(page.locator('#goal')).toHaveValue(original);
    await page.locator('#goal').fill('已保存的新任务版本');
    await page.locator('#close-editor').click();
    await page.locator('#save-leave').click();
    await expect(page.locator('h1')).toHaveText(original);
    await expect(page.locator('.task-meta')).toContainText('当前任务 v4');
    await expect(page.locator('#edit-task')).toBeFocused();
  });
  await check('invalid task and run combination exposes no mixed evidence or writes', async page => {
    await page.goto(`${url}#task=task-2&run=run-3`);
    await expect(page.getByRole('heading', { name: '运行不属于当前任务' })).toBeVisible();
    await expect(page.locator('#start-run')).toHaveCount(0);
    await expect(page.locator('#accept')).toHaveCount(0);
    await page.locator('#correct-task').click();
    await expect(page.locator('#run-id')).toHaveText('run-3');
  });
  await check('unknown resources remain visible when repository hides the blocking task', async page => {
    await page.locator('#scene').selectOption('interrupted');
    await page.locator('#repo').selectOption({ label: 'local-tools' });
    await page.locator('[data-task="task-2"]').click();
    await expect(page.locator('[data-task="task-2"]')).toBeFocused();
    await expect(page.locator('#resource')).toContainText('停止状态未知');
    await expect(page.locator('#start-run')).toBeDisabled();
    await page.locator('#go-lock').click();
    await expect(page.locator('#run-id')).toHaveText('run-3');
  });
  await check('repository command and timeout belong to the frozen attempt', async page => {
    await page.locator('#edit-task').click();
    const oldRepository = await page.locator('#repository').inputValue();
    const oldCommand = await page.locator('#command').inputValue();
    await page.locator('#repository').fill('E:\\Projects\\changed-after-run');
    await page.locator('#command').fill('npm run newer');
    await page.locator('#timeout').fill('120');
    await page.locator('#task-form button[type="submit"]').click();
    await page.locator('[data-phase="prepare"]').click();
    await expect(page.locator('#pane')).toContainText(oldRepository);
    await expect(page.locator('#pane')).not.toContainText('changed-after-run');
    await page.locator('[data-phase="test"]').click();
    await expect(page.locator('#pane')).toContainText(oldCommand);
    await page.locator('#accept').click();
    await page.locator('#start-run').click();
    await expect(page.locator('#launch-summary')).toContainText('120');
    await page.locator('#verify-choice').check();
    await page.locator('#confirm-launch').click();
    await page.locator('[data-phase="prepare"]').click();
    await expect(page.locator('#pane')).toContainText('changed-after-run');
    await page.locator('[data-phase="test"]').click();
    await expect(page.locator('#pane')).toContainText('npm run newer');
  });
  await check('no verification selection produces no verification or seal facts', async page => {
    await page.locator('#accept').click();
    await page.locator('#start-run').click();
    await expect(page.locator('#verify-choice')).not.toBeChecked();
    await page.locator('#confirm-launch').click();
    await page.locator('#advance').click();
    await expect(page.locator('.task-meta')).toContainText('未验证');
    await page.locator('[data-view="output"]').click();
    await expect(page.locator('#pane')).not.toContainText(/verify\s+exit|seal\s+保存/);
    await expect(page.locator('#accept')).toBeDisabled();
  });
  await check('verification in progress never reports an exit or passed result', async page => {
    await page.locator('#accept').click();
    await page.locator('#start-run').click();
    await page.locator('#verify-choice').check();
    await page.locator('#confirm-launch').click();
    await page.locator('#advance').click();
    await expect(page.locator('[data-phase="test"]')).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('#stage-card')).not.toContainText(/exit 0|命令通过|version_match=match/);
    await expect(page.locator('#pane')).toContainText(/尚未|未形成|执行中/);
    await expect(page.locator('#accept')).toBeDisabled();
    await page.locator('[data-phase="agent"]').click();
    await expect(page.locator('#stage-card')).not.toContainText('未取得最终退出事实');
    await expect(page.locator('#stage-card')).toContainText(/已退出|已结束/);
    await page.locator('#advance').click();
    await expect(page.locator('.task-meta')).toContainText('等待人工审核');
  });
  await check('read uncertainty survives task and attempt changes and gates all writes except cancel', async page => {
    await page.locator('#scene').selectOption('stale');
    await page.locator('#attempt').selectOption('run-2');
    await expect(page.locator('#resource')).toContainText('读取失联');
    await expect(page.locator('#start-run')).toBeDisabled();
    await page.locator('[data-task="task-2"]').click();
    await expect(page.locator('#resource')).toContainText('读取失联');
    await expect(page.locator('#start-run')).toBeDisabled();
    await page.locator('[data-task="task-1"]').click();
    await expect(page.locator('#accept')).toBeDisabled();
    await expect(page.locator('#reject')).toBeDisabled();
    await page.locator('#scene').selectOption('accepted');
    await expect(page.locator('#preview-delivery')).toBeDisabled();
    await page.locator('#scene').selectOption('running');
    await expect(page.locator('#cancel-run')).toBeEnabled();
    await page.locator('#recover').click();
    await expect(page.locator('#resource')).not.toContainText('读取失联');
  });
  await check('drift permits readable rejection, missing blocks review, and delivery preview returns focus', async page => {
    await page.locator('#scene').selectOption('drift');
    await expect(page.locator('#accept')).toBeDisabled();
    await expect(page.locator('#reject')).toBeEnabled();
    await page.locator('#reject').click();
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
    await expect(page.locator('#pane')).toContainText('已拒绝');
    await expect(page.locator('#start-run')).toBeEnabled();
    await page.locator('#scene').selectOption('missing');
    await expect(page.locator('#accept')).toBeDisabled();
    await expect(page.locator('#reject')).toBeDisabled();
    await page.locator('#scene').selectOption('accepted');
    await page.locator('#preview-delivery').click();
    await expect(page.locator('#info-body')).toContainText('run-3');
    await page.locator('#close-info').click();
    await expect(page.locator('#preview-delivery')).toBeFocused();
  });
  await check('invalid save keeps the draft editable and a new task can run with explicit verification', async page => {
    await page.locator('#accept').click();
    await page.locator('#new-task').click();
    await page.locator('#goal').fill('工作台新任务');
    await page.locator('#dod').fill('保留输入快照\n保留独立尝试');
    await page.locator('#repository').fill('E:\\Projects\\new-work');
    await page.locator('#command').fill('npm test');
    await page.locator('#goal').fill('');
    await page.locator('#close-editor').click();
    await page.locator('#save-leave').click();
    await expect(page.locator('#unsaved')).not.toBeVisible();
    await expect(page.locator('#editor')).toBeVisible();
    await expect(page.locator('#form-error')).toBeVisible();
    await expect(page.locator('#repository')).toHaveValue('E:\\Projects\\new-work');
    await page.locator('#goal').fill('工作台新任务');
    await page.locator('#task-form button[type="submit"]').click();
    await expect(page.locator('h1')).toHaveText('工作台新任务');
    await page.locator('#first-start').click();
    await expect(page.locator('#verify-choice')).not.toBeChecked();
    await page.locator('#verify-choice').check();
    await page.locator('#confirm-launch').click();
    await expect(page.locator('#start-run')).toBeDisabled();
    await page.locator('#advance').click();
    await page.locator('#advance').click();
    await expect(page.locator('#accept')).toBeEnabled();
  });
  await check('mobile targets and long input do not overflow', async page => {
    await page.setViewportSize({ width: 375, height: 812 });
    for (const selector of ['#new-task', '[data-filter="all"]', '#edit-task', '#start-run', '#repo', '#search', '[data-view="changes"]']) {
      expect((await page.locator(selector).boundingBox()).height, selector).toBeGreaterThanOrEqual(44);
    }
    await page.locator('#edit-task').click();
    await page.locator('#goal').fill('LongGoal'.repeat(100));
    await page.locator('#dod').fill(Array.from({ length: 20 }, (_, i) => `${i} 长完成标准 ${'LongRequirement'.repeat(20)}`).join('\n'));
    await page.locator('#task-form button[type="submit"]').click();
    await page.locator('#accept').click();
    await page.locator('#start-run').click();
    await page.locator('#confirm-launch').click();
    await expect(page.locator('h1')).toHaveText('LongGoal'.repeat(100));
    await expect(page.locator('.dod li')).toHaveCount(20);
    await page.screenshot({ path: `${output}/design-long-375.png`, fullPage: true });
    const overflow = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth,
      elements: [...document.querySelectorAll('h1,.heading,.dod,.dod li,.runbar,.runbar option,.runbar select')]
        .filter(n => n.getBoundingClientRect().right > innerWidth).map(n => ({ tag: n.tagName, class: n.className, right: n.getBoundingClientRect().right })) }));
    expect(overflow.scroll, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.width);
  });
  for (const [width, height] of [[1440, 1000], [1024, 768], [375, 812]]) {
    await check(`render ${width} no errors or page overflow`, async page => {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `${output}/design-${width}.png`, fullPage: true });
    });
  }
} finally { await browser.close(); }
writeFileSync(`${output}/design-interactions.json`, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
process.exitCode = results.every(result => result.passed) ? 0 : 1;
