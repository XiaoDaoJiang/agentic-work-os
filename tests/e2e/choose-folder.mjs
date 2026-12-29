import { expect } from '@playwright/test';

export async function chooseFolder(page, path, keyboard = false) {
  const root = path ?? '/fixture';
  await page.route(
    '**/api/work-directory',
    (route) =>
      route.fulfill({ json: { roots: [root], path: root, parent: null, entries: [], limited: false } }),
    { times: 1 },
  );
  const button = page.getByRole('button', { name: /^(添加工作目录|更换工作目录)$/ });
  if (keyboard) await button.press('Enter');
  else await button.click();
  const dialog = page.getByRole('dialog', { name: '选择工作目录' });
  const confirm = dialog.getByRole('button', { name: '选择当前目录' });
  await expect(confirm).toBeEnabled();
  if (keyboard) {
    if (path) await confirm.press('Enter');
    else await page.keyboard.press('Escape');
  } else if (path) await confirm.click();
  else await dialog.getByRole('button', { name: '取消' }).click();
  await expect(dialog).toBeHidden();
  if (path) await expect(page.getByRole('button', { name: '更换工作目录' })).toHaveAttribute('title', path);
}
