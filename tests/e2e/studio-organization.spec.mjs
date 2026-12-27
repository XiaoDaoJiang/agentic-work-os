import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../../apps/server/dist/app.js';

for (const width of [1280, 1440]) {
  test(
    'W1 W7 W8 a shared directory groups a nested work once and keeps a pinned older draft at ' + width,
    async ({ page }, info) => {
      test.setTimeout(60000);
      const dir = mkdtempSync(join(tmpdir(), 'work-org-'));
      const app = await createApplication({
        databasePath: join(dir, 'test.sqlite'),
        port: 0,
        intervalMs: 6,
        staticDir: resolve('apps/web/dist'),
      });
      const origin = app.origin;
      const { session_token } = await (await fetch(origin + '/api/session')).json();
      const post = async (path, input) => {
        const response = await fetch(origin + '/api' + path, {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json', 'X-WorkOS-Session': session_token },
          body: JSON.stringify(input),
        });
        expect(response.ok).toBe(true);
        return response.json();
      };
      const create = async (instruction) => {
        const { work } = await post('/works', { mode: 'demo', instruction, requestId: crypto.randomUUID() });
        for (let i = 0; i < 150; i++) {
          const result = await (await fetch(origin + '/api/works/' + work.id)).json();
          if (result.current.state === 'ready') return result;
          await delay(15);
        }
        throw Error('fixture not ready');
      };
      const button = (name) => page.getByRole('button', { name, exact: true });
      const dialog = page.getByRole('dialog', { name: '归属与关联' });
      async function organize(project, parentId, dirs, tags) {
        await button('归属与关联').click({ timeout: 5000 });
        await dialog.getByLabel('所属项目').fill(project);
        await dialog.getByLabel('上级工作').selectOption(parentId ?? '');
        await dialog.getByLabel('关联目录').fill(dirs);
        await dialog.getByLabel('标签').fill(tags);
        await button('保存归属').click();
        await expect(dialog.getByText('已保存工作归属')).toBeVisible();
      }
      async function shot(name) {
        await expect(page.locator('body')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: info.outputPath(width + '-' + name + '.png') });
      }
      try {
        await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
        const root = await create('星光放映夜');
        const parent = await create('准备宣传');
        const child = await create('邀请函');
        const budget = await create('预算表');
        const metadata = (workId, parentId, dirs) =>
          post('/works/' + workId + '/organization', {
            parentId,
            revision: 0,
            project: '社区',
            tags: [],
            directories: dirs,
          });
        await metadata(root.work.id, null, []);
        await metadata(parent.work.id, root.work.id, ['设计稿']);
        await metadata(budget.work.id, root.work.id, []);
        await page.goto(origin + '/?work=' + child.work.id);
        await organize('社区', parent.work.id, '设计稿\n活动资料', '宣传,邻居');
        await button('关联图').click();
        await dialog.getByLabel('引用哪项工作').selectOption(budget.work.id);
        await dialog.getByLabel('成果版本').selectOption(budget.current.id);
        await button('添加引用').click();
        await expect(dialog.getByRole('button', { name: /^预算表.*第 1 次/ })).toBeVisible();
        await post('/works/' + budget.work.id + '/revise', {
          runId: budget.current.id,
          requestId: crypto.randomUUID(),
          packageHash: null,
          instruction: '再做一份',
        });
        await page.reload();
        await button('归属与关联').click();
        await dialog.getByLabel('所属项目').fill('秋季');
        await expect(dialog.getByText(/切换项目会解除.*停用.*做法/)).toBeVisible();
        await dialog.getByLabel('所属项目').fill('社区');
        await dialog.getByLabel('标签').fill('未保存的文案');
        await page.keyboard.press('Escape');
        await button('归属与关联').click();
        await expect(dialog.getByLabel('标签')).toHaveValue('未保存的文案');
        await button('关联图').click();
        await shot('map');
        await dialog.getByRole('button', { name: /^预算表.*第 1 次/ }).click();
        await expect(page).toHaveURL(new RegExp('runId=' + budget.current.id));
        await expect(button('继续修改')).toHaveCount(0);
        await page.goBack();
        await expect(page).toHaveURL(new RegExp('work=' + child.work.id));
        await button('归属与关联').click();
        await expect(dialog.getByLabel('标签')).toHaveValue('未保存的文案');
        await page.keyboard.press('Escape');
        const records = page.getByRole('navigation', { name: '工作记录' });
        const filter = records.getByRole('combobox', { name: '查看方式' });
        await expect(records.getByRole('link', { name: /邀请函/ })).toBeVisible();
        await shot('tree');
        const reads = [];
        page.on('request', (r) => {
          if (new URL(r.url()).pathname.startsWith('/api/works/')) reads.push(r.url());
        });
        for (const mode of ['按状态', '按项目', '按标签', '按目录']) {
          await filter.selectOption({ label: mode });
          await expect(page).toHaveURL(new RegExp('work=' + child.work.id));
        }
        await expect(records.getByRole('link', { name: /邀请函/ })).toHaveCount(2);
        await expect(records.getByText('4 项')).toBeVisible();
        await shot('groups');
        expect(reads).toEqual([]);
        await page.keyboard.press('Control+k');
        const query = page.getByRole('searchbox');
        await query.fill('邻居 设计稿');
        const search = page.getByRole('dialog', { name: '查找工作' });
        await expect(search.getByRole('link')).toHaveCount(1);
        await expect(search).toContainText('星光放映夜 / 准备宣传');
        await query.press('ArrowDown');
        await query.press('Enter');
        await expect(search).toBeHidden();
        await button('归属与关联').click();
        await dialog.getByLabel('标签').fill('新标签');
        await post('/works/' + child.work.id + '/organization', {
          revision: 2,
          parentId: parent.work.id,
          project: '社区',
          tags: ['另一个窗口'],
          directories: ['设计稿'],
        });
        await button('保存归属').click();
        await expect(dialog.getByRole('alert')).toContainText('已有变化');
        await expect(dialog.getByLabel('标签')).toHaveValue('新标签');
        await page.keyboard.press('Escape');
        await button('归属与关联').click();
        await expect(dialog.getByRole('alert')).toContainText('已有变化');
        await expect(dialog.getByLabel('标签')).toHaveValue('新标签');
        await button('重新读取').click();
        await expect(dialog.getByLabel('标签')).toHaveValue('另一个窗口');
        await page.keyboard.press('Escape');
        await expect(button('归属与关联')).toBeFocused();
      } finally {
        await page.close();
        await app.close();
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      }
    },
  );
}
