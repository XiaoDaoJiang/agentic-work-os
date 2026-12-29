import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApplication } from '../dist/app.js';

test('browser only exposes folders in approved roots, excluding private data and redirects', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'awos-roots-'));
  let app;
  t.after(async () => {
    await app?.close();
    rmSync(tmp, { recursive: true, force: true });
  });
  const root = join(tmp, 'project'),
    data = join(root, 'state'),
    other = join(tmp, 'project-extra');
  const child = join(root, '中文 工程'),
    second = join(tmp, 'second');
  for (const path of [root, other, child, second, join(root, '.git')]) mkdirSync(path);
  writeFileSync(join(root, 'private.txt'), 'synthetic');
  symlinkSync(other, join(root, 'alias'), 'junction');
  app = await createApplication({
    databasePath: join(data, 'app.sqlite'),
    port: 0,
    workspaceRoots: [root, second],
  });

  const session = await (await fetch(app.origin + '/api/session')).json();
  async function browse(input) {
    const res = await fetch(app.origin + '/api/work-directory', {
      method: 'POST',
      headers: {
        Origin: app.origin,
        'X-WorkOS-Session': session.session_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    });
    return { status: res.status, ...(await res.json()) };
  }
  const listing = await browse({});
  assert.equal(listing.status, 200);
  assert.deepEqual(listing.entries, [{ name: '中文 工程', path: child }]);
  assert.deepEqual(listing.roots, [root, second]);
  assert.equal(listing.parent, null);
  if (process.platform === 'win32') assert.equal((await browse({ path: root.toUpperCase() })).parent, null);
  const [a, b] = await Promise.all([browse({ path: child }), browse({ path: second })]);
  assert.equal(a.parent, root);
  assert.equal(b.path, second);
  assert.equal(b.parent, null);
  for (const path of [
    other,
    join(root, 'alias'),
    join(root, '.git'),
    data,
    join(root, '..', 'project-extra'),
  ]) {
    const result = await browse({ path });
    assert.equal(result.status, 403);
    assert.ok(!result.message.includes(tmp));
  }
  for (const input of [null, [], { path: 42 }, { path: 'relative' }, { path: root, extra: true }])
    assert.equal((await browse(input)).status, 400);
  assert.equal((await browse({ path: join(root, 'missing') })).status, 400);
  const { WorkspaceDirectories } = await import('../dist/directory-picker.js');
  const roots = new WorkspaceDirectories([join(tmp, 'offline'), second], data);
  assert.equal((await roots.browse({})).path, second);
});
