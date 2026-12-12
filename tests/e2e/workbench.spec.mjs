import {test, expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startTestService} from '../../tools/test-service.mjs';

const taskInput = (goal, repository_path) => ({goal, repository_path, definition_of_done: [`${goal} acceptance`], verification_draft: {command: 'DO_NOT_EXECUTE', timeout_seconds: 60}});
const alpha = {id: 'task-alpha', revision: 2, state: 'ready', ...taskInput('snapshot current task', 'C:/fixture/alpha')};
const beta = {id: 'task-beta', revision: 1, state: 'ready', ...taskInput('Other repository task', 'C:/fixture/beta')};
const makeRun = (id, task, goal) => ({id, task_id: task.id, state: 'succeeded', phase: 'complete', execution_mode: 'mock', scenario: 'success', created_at: '2026-11-06T01:00:00Z', terminal_reason: 'mock_success', input_snapshot: {schema_version: 1, task: {...task, revision: 1, goal, definition_of_done: [`${goal} acceptance`]}}});
const seededRuns = [makeRun('alpha-new', alpha, 'Alpha second frozen goal'), makeRun('alpha-old', alpha, 'Alpha first frozen goal'), makeRun('beta-old', beta, 'Beta frozen goal')];
const emptyEvidence = {stages: [], captures: [], output: [], verification: null};
const taskButton = (page, goal) => page.getByRole('button', {name: `查看 Task ${goal}`, exact: true});
const unsaved = page => page.getByRole('dialog', {name: '保留这次输入修改？'});
const selection = page => new URLSearchParams(new URL(page.url()).hash.slice(1));
const requestTask = (page, task, run) => page.evaluate(({task, run}) => {location.hash = `task=${task}&run=${run}`;}, {task, run});

async function fixture(page) {
  const directory = mkdtempSync(join(tmpdir(), 'workos-workbench-ui-'));
  const service = await startTestService(directory);
  const state = {tasks: structuredClone([alpha, beta]), runs: structuredClone(seededRuns), lock: null, evidence: {}, reviews: {}, writes: [], reads: 0, saveError: '', saveHold: null, cancelError: '', cancelHold: null};
  await page.route('**/api/**', async route => {
    const {pathname: path} = new URL(route.request().url());
    const method = route.request().method();
    const id = path.split('/')[3];
    if (method !== 'GET') {
      const input = route.request().postDataJSON();
      state.writes.push({path, method, input});
      if (method === 'PATCH' && path.startsWith('/api/tasks/')) {
        if (state.saveHold) await state.saveHold;
        if (state.saveError) {await route.fulfill({status: 503, json: {message: state.saveError}}); return;}
        state.tasks = state.tasks.map(task => task.id === id ? {...task, ...input, revision: task.revision + 1} : task);
        await route.fulfill({json: state.tasks.find(task => task.id === id)}); return;
      }
      if (path.endsWith('/cancel')) {
        const acknowledgedRun = state.runs.find(run => run.id === id);
        if (state.cancelHold) await state.cancelHold;
        if (state.cancelError) {await route.fulfill({status: 503, json: {message: state.cancelError}}); return;}
        await route.fulfill({json: acknowledgedRun}); return;
      }
      // UI injection must never fall through to a real execution or review write.
      await route.fulfill({status: 409, json: {message: 'UI fixture refuses execution and review writes'}}); return;
    }
    if (path === '/api/session' || path === '/api/capabilities') {
      await route.fulfill({json: {session_token: 'ui-only', real_execution: true, accept: true, codex_profile: {reason: 'UI fixture only; no CLI execution'}}}); return;
    }
    if (path === '/api/tasks') state.reads++;
    const value = path === '/api/tasks' ? state.tasks : path === '/api/runs' ? state.runs : path === '/api/resource-lock' ? state.lock
      : path.startsWith('/api/tasks/') ? state.tasks.find(task => task.id === id)
      : path.endsWith('/facts') ? {resource_state: state.lock?.run_id === id ? 'unknown' : 'safe'}
      : path.endsWith('/evidence') ? state.evidence[id] ?? emptyEvidence
      : path.endsWith('/review') ? state.reviews[id] ?? null
      : path.endsWith('/logs') ? [] : state.runs.find(run => run.id === id);
    await route.fulfill({json: value ?? null});
  });
  return {service, state, async close() {await page.close(); await service.stop(); rmSync(directory, {recursive: true, force: true});}};
}

async function edit(page, goal) {
  await page.getByRole('button', {name: '编辑输入', exact: true}).click();
  await page.getByLabel('目标', {exact: true}).fill(goal);
}

async function runningFixture(page) {
  const fixtureState = await fixture(page);
  fixtureState.state.runs = [{...seededRuns[0], execution_mode: 'real', state: 'running', phase: 'agent', terminal_reason: null}];
  fixtureState.state.lock = {run_id: 'alpha-new', task_id: null, facts: {resource_state: 'unknown', resource_lock: 'held'}};
  return fixtureState;
}

test('W1: repository and goal filters preserve a persisted historical mock Run across reload', async ({page}, testInfo) => {
  test.setTimeout(60000);
  const directory = mkdtempSync(join(tmpdir(), 'workos-workbench-persisted-'));
  const service = await startTestService(directory);
  try {
    const session = await (await page.request.get(`${service.origin}/api/session`)).json();
    const write = async (method, path, data) => {
      const response = await page.request.fetch(`${service.origin}${path}`, {method, data, headers: {Origin: service.origin, 'X-WorkOS-Session': session.session_token}});
      expect(response.ok()).toBe(true); return response.json();
    };
    let task = await write('POST', '/api/tasks', taskInput('snapshot first task', 'C:/fixture/alpha'));
    const other = await write('POST', '/api/tasks', taskInput('Other repository task', 'C:/fixture/beta'));
    const start = async () => {
      const {run} = await write('POST', `/api/tasks/${task.id}/runs`, {execution_mode: 'mock', scenario: 'success', request_id: randomUUID()});
      await expect.poll(async () => (await (await page.request.get(`${service.origin}/api/runs/${run.id}`)).json()).state).toBe('succeeded');
      return run;
    };
    const first = await start();
    task = await write('PATCH', `/api/tasks/${task.id}`, taskInput('snapshot second task', 'C:/fixture/alpha'));
    const second = await start();
    await page.goto(`${service.origin}/#task=${task.id}&run=${second.id}`);
    await page.getByLabel('仓库筛选', {exact: true}).selectOption(task.repository_path);
    await expect(taskButton(page, task.goal)).toBeVisible();
    await expect(taskButton(page, other.goal)).toHaveCount(0);
    await page.getByLabel('搜索任务', {exact: true}).fill('snapshot');
    await expect(taskButton(page, task.goal)).toBeVisible();
    await page.getByLabel('运行尝试', {exact: true}).selectOption(first.id);
    await expect(page.getByTestId('frozen-goal')).toHaveText(first.input_snapshot.task.goal);
    await expect(page.getByTestId('run-state')).toHaveText('模拟成功');
    await expect(page.getByRole('region', {name: '运行结果', exact: true})).toBeVisible();
    expect(selection(page).get('run')).toBe(first.id);
    await page.getByLabel('搜索任务', {exact: true}).fill('no matching task');
    await expect(taskButton(page, task.goal)).toHaveCount(0);
    await expect(page.getByTestId('run-id')).toHaveText(first.id);
    await page.reload();
    await expect(page.getByTestId('run-id')).toHaveText(first.id);
    await expect(page.getByTestId('frozen-goal')).toHaveText('snapshot first task');
    for (const viewport of [{width: 1440, height: 1000}, {width: 375, height: 812}]) {
      await page.setViewportSize(viewport);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await page.screenshot({path: testInfo.outputPath(`workbench-history-${viewport.width}.png`), fullPage: true});
    }
    const saved = await (await page.request.get(`${service.origin}/api/tasks/${task.id}`)).json();
    expect(saved.state).toBe('ready'); expect(saved.revision).toBe(2);
    expect(await (await page.request.get(`${service.origin}/api/runs`)).json()).toHaveLength(2);
  } finally {await page.close(); await service.stop(); rmSync(directory, {recursive: true, force: true});}
});

test('W1: late Cancel acknowledgement cannot overwrite a terminal Run already observed by polling', async ({page}) => {
  const f = await runningFixture(page);
  let release;
  f.state.cancelHold = new Promise(resolve => {release = resolve;});
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-new`);
    await page.getByRole('button', {name: /^请求取消 (Codex|Run)$/}).click();
    await expect.poll(() => f.state.writes.length).toBe(1);
    f.state.runs[0] = {...f.state.runs[0], state: 'succeeded', terminal_reason: 'agent_exited_unverified'};
    f.state.lock = null;
    const runState = page.getByTestId('run-state');
    await expect(runState).toHaveText('Agent 已退出 · 尚未验证');
    const observations = await page.evaluateHandle(() => {
      const labels = new Set();
      const observer = new MutationObserver(() => labels.add(document.querySelector('[data-testid="run-state"]')?.textContent));
      observer.observe(document.body, {characterData: true, childList: true, subtree: true});
      return {labels, observer};
    });
    const response = page.waitForResponse(r => r.url().endsWith('/cancel'));
    release();
    expect((await (await response).json()).state).toBe('running');
    const reads = f.state.reads;
    await expect.poll(() => f.state.reads).toBeGreaterThan(reads + 1);
    await expect(runState).toHaveText('Agent 已退出 · 尚未验证');
    const observed = await observations.evaluate(({labels, observer}) => {observer.disconnect(); return [...labels];});
    expect(observed.filter(label => label !== 'Agent 已退出 · 尚未验证')).toEqual([]);
    await expect(page.getByTestId('cancel-status')).toHaveCount(0);
    expect(f.state.writes).toHaveLength(1);
  } finally {release(); await f.close();}
});

test('W1: a cross-Task Run hash cannot mix evidence or expose writes, and offers its actual owner', async ({page}) => {
  const f = await fixture(page);
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=beta-old`);
    await expect(page.getByText('运行不属于当前任务', {exact: true})).toBeVisible();
    await expect(page.getByTestId('frozen-goal')).toHaveCount(0);
    await expect(page.getByTestId('snapshot')).toHaveCount(0);
    await expect(page.getByRole('region', {name: '运行结果', exact: true})).toHaveCount(0);
    const writes = page.getByRole('button', {name: /^(启动 (mock|Codex) Run|请求取消 (Run|Codex)|接受交付物|重新检查并接受|拒绝本次结果|检查并下载交付物|保存 Task 修改)$/});
    for (const button of await writes.all()) await expect(button).toBeDisabled();
    await page.getByRole('button', {name: '打开 Run 所属任务', exact: true}).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await expect(page.getByTestId('frozen-goal')).toHaveText('Beta frozen goal');
    expect(selection(page).get('task')).toBe(beta.id); expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W1: a filtered-out review occupies the global Run slot, and an unknown lock remains reachable', async ({page}) => {
  const f = await fixture(page);
  f.state.runs[2] = {...f.state.runs[2], execution_mode: 'real', state: 'waiting_review', phase: 'review', input_snapshot: {...f.state.runs[2].input_snapshot, execution: {review_identity: 'ui-only'}, verification: {requested_command: 'DO_NOT_EXECUTE'}}};
  f.state.evidence['beta-old'] = {...emptyEvidence, verification: {outcome: 'passed', exit_code: 0, version_match: 'match'}};
  f.state.reviews['beta-old'] = {package: {id: 'package-beta', sha256: 'b'.repeat(64)}, decision: null, artifacts: [{artifact: {type: 'change_package'}, status: 'healthy'}], blockers: [], diff: 'Beta sealed diff', last_check: {drift: 'clear'}, delivery_integrity: null};
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-old`);
    await page.getByLabel('仓库筛选', {exact: true}).selectOption(alpha.repository_path);
    await page.getByLabel('搜索任务', {exact: true}).fill('snapshot');
    await expect(taskButton(page, beta.goal)).toHaveCount(0);
    expect(f.state.lock).toBeNull();
    await expect(page.getByRole('button', {name: '启动 mock Run', exact: true})).toBeDisabled();
    await page.getByRole('button', {name: /查看(?:活动运行|待审核 Run)/}).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await expect(page.getByTestId('frozen-goal')).toHaveText('Beta frozen goal');
    await expect(page.getByTestId('current-phase')).toContainText('人工审核');
    await expect(page.getByTestId('verification-result')).toContainText('验证前后捕获版本一致');
    await expect(page.getByTestId('next-step')).toContainText('人工决定');
    await expect(page.getByRole('region', {name: '交付物审核'})).toBeVisible();
    await taskButton(page, alpha.goal).click();
    f.state.runs[2] = {...f.state.runs[2], state: 'interrupted', phase: 'agent'};
    f.state.lock = {run_id: 'beta-old', task_id: null, facts: {resource_state: 'unknown', resource_lock: 'held'}};
    await expect(page.getByTestId('current-resource')).toContainText('持锁');
    await expect(page.getByRole('button', {name: '启动 mock Run', exact: true})).toBeDisabled();
    await page.getByRole('button', {name: '查看阻塞 Run', exact: true}).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await expect(page.getByTestId('run-state')).toHaveText('停止状态未知 · 资源保持锁定');
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W1: dirty input can stay or be explicitly discarded without changing a frozen Run', async ({page}) => {
  const f = await fixture(page);
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-old`);
    await edit(page, 'Unsaved alpha draft');
    await requestTask(page, alpha.id, 'beta-old');
    await unsaved(page).getByRole('button', {name: '留在当前任务', exact: true}).click();
    expect(selection(page).get('task')).toBe(alpha.id);
    expect(selection(page).get('run')).toBe('alpha-old');
    await expect(page.getByLabel('目标', {exact: true})).toHaveValue('Unsaved alpha draft');
    await expect(page.getByTestId('run-id')).toHaveText('alpha-old');
    await requestTask(page, beta.id, 'beta-old');
    await unsaved(page).getByRole('button', {name: '留在当前任务', exact: true}).click();
    expect(selection(page).get('task')).toBe(alpha.id);
    await expect(page.getByLabel('目标', {exact: true})).toHaveValue('Unsaved alpha draft');
    await expect(page.getByTestId('frozen-goal')).toHaveText('Alpha first frozen goal');
    await requestTask(page, beta.id, 'beta-old');
    await unsaved(page).getByRole('button', {name: '放弃修改', exact: true}).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    expect(selection(page).get('task')).toBe(beta.id); expect(f.state.writes).toEqual([]);
    expect(f.state.tasks[0].goal).toBe(alpha.goal);
  } finally {await f.close();}
});

test('W1: save-and-continue waits for persistence; failure retains draft and requires an explicit retry', async ({page}) => {
  const f = await fixture(page); let release = () => {};
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-old`);
    await edit(page, 'Persisted next goal');
    await requestTask(page, beta.id, 'beta-old');
    f.state.saveError = 'UI injected save failure';
    await unsaved(page).getByRole('button', {name: '保存并继续', exact: true}).click();
    await expect(page.getByRole('alert').filter({hasText: 'UI injected save failure'})).toBeVisible();
    expect(selection(page).get('task')).toBe(alpha.id);
    await expect(page.getByLabel('目标', {exact: true})).toHaveValue('Persisted next goal');
    expect(f.state.tasks[0].goal).toBe(alpha.goal); expect(f.state.writes).toHaveLength(1);
    const readCount = f.state.reads; await expect.poll(() => f.state.reads).toBeGreaterThan(readCount);
    expect(f.state.writes).toHaveLength(1);
    f.state.saveError = ''; f.state.saveHold = new Promise(resolve => release = resolve);
    await requestTask(page, beta.id, 'beta-old');
    await unsaved(page).getByRole('button', {name: '保存并继续', exact: true}).click();
    await expect.poll(() => f.state.writes.length).toBe(2);
    expect(selection(page).get('task')).toBe(alpha.id);
    await expect(page.getByLabel('目标', {exact: true})).toHaveValue('Persisted next goal');
    f.state.saveHold = null; release();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    expect(f.state.tasks[0].goal).toBe('Persisted next goal'); expect(f.state.tasks[0].revision).toBe(3);
    expect(f.state.runs.find(run => run.id === 'alpha-old').input_snapshot.task.goal).toBe('Alpha first frozen goal');
    expect(f.state.writes.map(write => [write.method, write.path])).toEqual([['PATCH', `/api/tasks/${alpha.id}`], ['PATCH', `/api/tasks/${alpha.id}`]]);
  } finally {release(); await f.close();}
});

test('W1: browser back and forward protect dirty input, and reload uses the native unsaved prompt', async ({page}) => {
  const f = await fixture(page);
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-old`);
    await taskButton(page, beta.goal).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await edit(page, 'Beta browser-history draft');
    await page.goBack();
    await unsaved(page).getByRole('button', {name: '留在当前任务', exact: true}).click();
    expect(selection(page).get('task')).toBe(beta.id);
    await expect(page.getByLabel('目标', {exact: true})).toHaveValue('Beta browser-history draft');
    await page.goBack();
    await unsaved(page).getByRole('button', {name: '放弃修改', exact: true}).click();
    await expect(page.getByTestId('run-id')).toHaveText('alpha-old');
    await page.goForward();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await edit(page, 'Beta reload draft');
    const documentHandle = await page.evaluateHandle(() => document);
    const prompt = page.waitForEvent('dialog');
    await page.evaluate(() => {setTimeout(() => location.reload(), 0);});
    const dialog = await prompt;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
    expect(await documentHandle.evaluate(original => original === document)).toBe(true);
    expect(selection(page).get('task')).toBe(beta.id);
    await expect(page.getByLabel('目标', {exact: true})).toHaveValue('Beta reload draft');
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W1: Cancel pending and a 200 running response never claim confirmed cancellation', async ({page}) => {
  const f = await runningFixture(page); let release = () => {};
  f.state.cancelHold = new Promise(resolve => release = resolve);
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-new`);
    await page.getByRole('button', {name: /^请求取消 (Codex|Run)$/}).click();
    await expect.poll(() => f.state.writes.length).toBe(1);
    await expect(page.getByTestId('cancel-status')).toContainText('请求中');
    await expect(page.getByTestId('run-state')).toHaveText('Codex 执行中');
    await expect(page.getByTestId('current-resource')).toContainText('持锁');
    f.state.cancelHold = null; release();
    await expect(page.getByTestId('cancel-status')).toContainText('停止未确认');
    await expect(page.getByTestId('run-state')).toHaveText('Codex 执行中');
    await expect(page.getByRole('button', {name: '启动 mock Run', exact: true})).toBeDisabled();
    await page.reload();
    await expect(page.getByTestId('run-state')).toHaveText('Codex 执行中');
    await expect(page.getByTestId('cancel-status')).toHaveCount(0);
    expect(f.state.writes).toHaveLength(1);
    f.state.runs[0] = {...f.state.runs[0], state: 'cancelled', terminal_reason: 'agent_cancelled'};
    f.state.lock = null;
    await expect(page.getByTestId('run-state')).toHaveText('已确认取消');
    await expect(page.getByTestId('current-resource')).toContainText('当前未持锁');
    expect(f.state.writes).toHaveLength(1);
  } finally {release(); await f.close();}
});

for (const terminal of ['interrupted', 'succeeded']) test(`W1: failed Cancel retries only explicitly and preserves the server's ${terminal} outcome`, async ({page}) => {
  const f = await runningFixture(page);
  f.state.cancelError = 'UI injected cancel failure';
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-new`);
    const cancel = page.getByRole('button', {name: /^请求取消 (Codex|Run)$/});
    await cancel.click();
    await expect(page.getByTestId('cancel-status')).toContainText('尚未确认收到请求');
    await expect(cancel).toBeEnabled();
    const reads = f.state.reads; await expect.poll(() => f.state.reads).toBeGreaterThan(reads);
    expect(f.state.writes).toHaveLength(1);
    f.state.cancelError = ''; await cancel.click();
    await expect(page.getByTestId('cancel-status')).toContainText('停止未确认');
    expect(f.state.writes).toHaveLength(2);
    f.state.runs[0] = {...f.state.runs[0], state: terminal, terminal_reason: terminal === 'interrupted' ? 'resource_unknown' : 'agent_exited_unverified'};
    if (terminal === 'succeeded') f.state.lock = null;
    await expect(page.getByTestId('run-state')).toHaveText(terminal === 'interrupted' ? '停止状态未知 · 资源保持锁定' : 'Agent 已退出 · 尚未验证');
    await expect(page.getByTestId('cancel-status')).toHaveCount(0);
    if (terminal === 'interrupted') {
      await expect(page.getByTestId('current-resource')).toContainText('持锁');
      await expect(page.getByRole('button', {name: '启动 mock Run', exact: true})).toBeDisabled();
    }
    expect(f.state.writes).toHaveLength(2);
  } finally {await f.close();}
});
