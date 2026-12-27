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
const taskLink = (page, goal) => page.getByRole('link', {name: `查看工作 ${goal}`, exact: true});
const unsaved = page => page.getByRole('dialog', {name: '保留这次输入修改？'});
const selection = page => new URLSearchParams(new URL(page.url()).hash.slice(1));
const requestTask = (page, task, run) => page.evaluate(({task, run}) => {location.hash = `task=${task}&run=${run}`;}, {task, run});

async function fixture(page) {
  const directory = mkdtempSync(join(tmpdir(), 'workos-workbench-ui-'));
  const service = await startTestService(directory);
  const state = {tasks: structuredClone([alpha, beta]), runs: structuredClone(seededRuns), lock: null, evidence: {}, reviews: {}, writes: [], reads: 0, saveError: '', saveHold: null, cancelError: '', cancelHold: null};
  await page.route('**/api/**', async route => {
    const {pathname: path} = new URL(route.request().url());
    if(path.startsWith('/api/work')) return route.continue();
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
    const value = path === '/api/tasks' ? state.tasks : path === '/api/runs' ? state.runs : path === '/api/activity' ? {lock:state.lock,activeWorkId:null}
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

const evidenceNav = page => page.getByRole('navigation', {name: '证据导航', exact: true});
const stageButton = (page, label) => page.getByLabel('运行步骤', {exact: true}).getByRole('button', {name: label, exact: true});
const stagePanel = page => page.getByRole('region', {name: '阶段检查', exact: true});
const verificationPanel = page => page.getByRole('region', {name: '验证证据', exact: true});
const showDiagnostics = page => page.getByText('执行详情', {exact: true}).click();

test('项目版本先展示本次要求，展开详情才展示内部编号和执行信息', async ({page}) => {
  const f = await fixture(page);
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-old`);
    await expect(page.getByTestId('frozen-goal')).toHaveText('Alpha first frozen goal');
    await expect(page.getByRole('heading', {level: 1, name: alpha.goal})).toBeVisible();
    await expect(page.getByTestId('run-id')).not.toBeVisible();
    const displayed = await page.locator('main').innerText();
    expect(displayed).not.toMatch(/代码工作台|仓库|\bGit\b|alpha-old|task-alpha|DO_NOT_EXECUTE/);
    await showDiagnostics(page);
    await expect(page.getByTestId('run-id')).toHaveText('alpha-old');
    await expect(page.getByTestId('run-id')).toBeVisible();
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});
const frozenRun = (run, command, state = 'running', phase = 'test') => ({
  ...run, execution_mode: 'real', state, phase, terminal_reason: null,
  input_snapshot: {...run.input_snapshot, execution_mode: 'real', verification: {requested_command: command}},
});

async function startRequestFixture(page, failFirst = false) {
  const f = await fixture(page);
  const requests = [];
  await page.route(`**/api/tasks/${alpha.id}/runs`, async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON();
    requests.push(body);
    if (failFirst && requests.length === 1) {
      return route.fulfill({status: 503, json: {message: 'fixture start response unavailable'}});
    }
    const task = f.state.tasks.find(item => item.id === alpha.id);
    const run = makeRun(`fixture-start-${requests.length}`, task, task.goal);
    run.execution_mode = 'real';
    run.input_snapshot.task = {...task};
    if (body.verify) run.input_snapshot.verification = {requested_command: task.verification_draft.command};
    run.terminal_reason = body.verify ? 'verification_command_exit' : 'agent_exited_unverified';
    f.state.runs.unshift(run);
    return route.fulfill({status: 201, json: {run, replay: false}});
  });
  await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-old`);
  await page.getByLabel('执行方式', {exact: true}).selectOption('real');
  return {...f, requests, choice: page.getByRole('checkbox', {name: '本次执行验证'}),
    start: page.getByRole('button', {name: '启动 Codex', exact: true})};
}

test('V1: two successful starts only verify the explicitly selected attempt', async ({page}) => {
  const f = await startRequestFixture(page);
  try {
    await f.choice.check();
    await f.start.click();
    await expect(page.getByTestId('run-id')).toHaveText('fixture-start-1');
    const checkedAfterStart = await f.choice.isChecked();
    await f.start.click();
    await expect(page.getByTestId('run-id')).toHaveText('fixture-start-2');
    const [first, second] = f.requests;
    expect(first).toEqual({execution_mode: 'real', request_id: expect.any(String), verify: true, expected_task_revision: 2});
    expect(second.verify ?? false).toBe(false);
    expect(second).not.toHaveProperty('expected_task_revision');
    expect(second.request_id).not.toBe(first.request_id);
    expect(checkedAfterStart).toBe(false);
    expect(f.requests).toHaveLength(2);
  } finally {await f.close();}
});

test('V1: returning to another task cannot reuse its earlier unsubmitted verification choice', async ({page}) => {
  const f = await startRequestFixture(page);
  try {
    await f.choice.check();
    await taskLink(page, beta.goal).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await taskLink(page, alpha.goal).click();
    await expect(page.getByTestId('run-id')).toHaveText('alpha-new');
    await page.getByLabel('执行方式', {exact: true}).selectOption('real');
    const checkedAfterReturn = await f.choice.isChecked();
    await f.start.click();
    await expect(page.getByTestId('run-id')).toHaveText('fixture-start-1');
    expect(f.requests[0].verify ?? false).toBe(false);
    expect(f.requests[0]).not.toHaveProperty('expected_task_revision');
    expect(checkedAfterReturn).toBe(false);
    expect(f.requests).toHaveLength(1);
  } finally {await f.close();}
});

test('V1: saving a new task revision invalidates the old command choice and reselects the new revision', async ({page}) => {
  const f = await startRequestFixture(page);
  try {
    await f.choice.check();
    await page.getByRole('button', {name: '编辑输入', exact: true}).click();
    await page.getByLabel('检查命令（仅保存）', {exact: true}).fill('FIXTURE_ONLY_NEW_COMMAND');
    await page.getByRole('button', {name: '保存修改', exact: true}).click();
    await expect(page.getByText('修改已保存', {exact: true})).toBeVisible();
    const checkedAfterSave = await f.choice.isChecked();
    await f.choice.check();
    await f.start.click();
    await expect(page.getByTestId('run-id')).toHaveText('fixture-start-1');
    expect(f.requests[0]).toMatchObject({verify: true, expected_task_revision: 3});
    expect(checkedAfterSave).toBe(false);
    expect(f.requests).toHaveLength(1);
  } finally {await f.close();}
});

test('V1: an ambiguous start retries explicitly with the original request id and frozen verification payload', async ({page}) => {
  const f = await startRequestFixture(page, true);
  try {
    await f.choice.check();
    await f.start.click();
    await expect(page.getByRole('alert').filter({hasText: 'fixture start response unavailable'})).toBeVisible();
    await expect(f.choice).toBeChecked();
    await expect(f.choice).toBeDisabled();
    const reads = f.state.reads;
    await expect.poll(() => f.state.reads).toBeGreaterThan(reads + 1);
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]).toEqual({execution_mode: 'real', request_id: expect.any(String), verify: true, expected_task_revision: 2});
    await taskLink(page, beta.goal).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await taskLink(page, alpha.goal).click();
    await expect(f.choice).toBeChecked();
    await expect(f.choice).toBeDisabled();
    // A rejected session on retry still leaves the first write's outcome unknown.
    let rejectedBody;
    await page.route(`**/api/tasks/${alpha.id}/runs`, async route => {
      rejectedBody = route.request().postDataJSON();
      await route.fulfill({status: 403, json: {code: 'LOCAL_SESSION_REQUIRED', message: 'fixture session expired'}});
    }, {times: 1});
    await f.start.click();
    await expect(page.getByRole('alert').filter({hasText: 'fixture session expired'})).toBeVisible();
    expect(rejectedBody).toEqual(f.requests[0]);
    await expect(f.choice).toBeDisabled();
    await page.route(`**/api/tasks/${alpha.id}/runs`, async route => {
      rejectedBody = route.request().postDataJSON();
      await route.fulfill({status: 409, json: {code: 'RESOURCE_HELD', message: 'fixture owner unknown'}});
    }, {times: 1});
    await f.start.click();
    await expect(page.getByRole('alert').filter({hasText: '还不能确认上次工作已停止'})).toBeVisible();
    expect(rejectedBody).toEqual(f.requests[0]);
    await expect(f.choice).toBeDisabled();
    await f.start.click();
    await expect(page.getByTestId('run-id')).toHaveText('fixture-start-2');
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1]).toEqual(f.requests[0]);
  } finally {await f.close();}
});

for (const [scenario, afterUnknownStart, status, code] of [
  ['first start rejected by session', false, 403, 'LOCAL_SESSION_REQUIRED'],
  ['retry rejected by repository preflight', true, 400, 'REPOSITORY_UNAVAILABLE'],
  ['retry rejected because the project has no first commit', true, 400, 'REPOSITORY_HEAD_REQUIRED'],
  ['retry rejected by the frozen verification command size limit', true, 400, 'INVALID_INPUT'],
]) test(`V1: ${scenario} releases the mode and verification choice`, async ({page}) => {
  const f = await startRequestFixture(page, afterUnknownStart);
  const mode = page.getByLabel('执行方式', {exact: true});
  try {
    if (code === 'INVALID_INPUT') {
      // The Task accepts 6,000 characters; the frozen command exceeds the 16,000-byte limit.
      await page.getByRole('button', {name: '编辑输入', exact: true}).click();
      await page.getByLabel('检查命令（仅保存）', {exact: true}).fill('验'.repeat(6000));
      await page.getByRole('button', {name: '保存修改', exact: true}).click();
      await expect(page.getByText('修改已保存', {exact: true})).toBeVisible();
    }
    await f.choice.check();
    if (afterUnknownStart) {
      await f.start.click();
      await expect(page.getByRole('alert').filter({hasText: 'fixture start response unavailable'})).toBeVisible();
      await expect(f.choice).toBeDisabled();
    }
    let rejectedBody;
    await page.route(`**/api/tasks/${alpha.id}/runs`, async route => {
      rejectedBody = route.request().postDataJSON();
      await route.fulfill({status, json: {code, message: scenario}});
    }, {times: 1});
    await f.start.click();
    await expect(page.getByRole('alert').filter({hasText: scenario === 'retry rejected by repository preflight' ? '核对项目目录和访问权限' : scenario})).toBeVisible();
    if (afterUnknownStart) expect(rejectedBody).toEqual(f.requests[0]);
    await taskLink(page, beta.goal).click();
    await taskLink(page, alpha.goal).click();
    await expect(mode).toBeEnabled();
    await mode.selectOption('mock');
    await expect(page.getByRole('button', {name: '开始演示', exact: true})).toBeEnabled();
    await mode.selectOption('real');
    await expect(f.choice).not.toBeChecked();
    await f.start.click();
    await expect(page.getByTestId('run-id')).toHaveText(afterUnknownStart ? 'fixture-start-2' : 'fixture-start-1');
    const nextBody = f.requests.at(-1);
    expect(nextBody.request_id).not.toBe(rejectedBody.request_id);
    expect(nextBody).not.toHaveProperty('verify');
  } finally {await f.close();}
});

test('W2: a running verification waits for a result in both the evidence card and the stage inspection', async ({page}) => {
  const f = await fixture(page);
  f.state.runs[0] = frozenRun(seededRuns[0], 'check-frozen-pending');
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-new`);
    await expect(page.getByTestId('current-phase')).toContainText('验证');
    await showDiagnostics(page);
    await stageButton(page, '验证').click({timeout: 5000});
    const stage = stagePanel(page);
    await expect(stage).toContainText('check-frozen-pending');
    await expect(stage).toContainText(/等.*验证结果|验证结果尚未形成/);
    const success = /退出码\s*[:：·]?\s*0|exit\s*0|passed|命令通过|验证前后捕获版本一致/i;
    await expect(stage).not.toContainText(success);
    await evidenceNav(page).getByRole('button', {name: '验证', exact: true}).click();
    const card = verificationPanel(page);
    await expect(card).toContainText('check-frozen-pending');
    await expect(card).toContainText(/等.*验证结果|验证结果尚未形成/);
    await expect(card).not.toContainText(success);
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W2: late evidence never appears under the next Run even for one poll', async ({page}) => {
  const f = await fixture(page);
  f.state.runs[0] = frozenRun(seededRuns[0], 'verify-new-run');
  f.state.runs[1] = frozenRun(seededRuns[1], 'verify-old-run', 'failed');
  f.state.evidence['alpha-old'] = {...emptyEvidence, verification: {outcome: 'failed', exit_code: 73, version_match: 'changed'}};
  const oldPending = Promise.withResolvers();
  const releaseOld = Promise.withResolvers();
  const newPending = Promise.withResolvers();
  const releaseNew = Promise.withResolvers();
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-old`);
    const result = page.getByRole('region', {name: '运行结果', exact: true});
    await expect(result).toContainText('命令失败', {useInnerText: true});
    await page.route('**/runs/alpha-old/evidence', async route => {
      oldPending.resolve(); await releaseOld.promise;
      await route.fulfill({json: {...emptyEvidence, verification: {outcome: 'timeout', exit_code: null, version_match: 'unknown'}}});
    });
    await page.route('**/runs/alpha-new/evidence', async route => {
      newPending.resolve(); await releaseNew.promise; await route.fulfill({json: emptyEvidence});
    });
    await oldPending.promise;
    const mixed = await page.evaluateHandle(() => {
      const samples = [];
      const observer = new MutationObserver(() => {
        const identity = document.querySelector('[data-testid="run-id"]');
        if (identity?.textContent !== 'alpha-new') return;
        const visible = identity.closest('section').innerText;
        if (/命令失败|已确认超时|退出码\s*73|命令通过|捕获版本一致/.test(visible)) samples.push(visible);
      });
      observer.observe(document.body, {childList: true, characterData: true, subtree: true});
      return {samples, observer};
    });
    await page.getByLabel('查看版本', {exact: true}).selectOption('alpha-new');
    await newPending.promise;
    await expect(page.getByTestId('run-id')).toHaveText('alpha-new');
    await expect(result).toContainText('正在读取');
    releaseNew.resolve();
    await expect(result).toContainText(/等.*验证结果|验证结果尚未形成/);
    const late = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/alpha-old/evidence'));
    releaseOld.resolve();
    expect((await (await late).json()).verification.outcome).toBe('timeout');
    await page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/alpha-new/evidence'));
    await expect(result).toContainText(/等.*验证结果|验证结果尚未形成/);
    expect(await mixed.evaluate(({samples, observer}) => {observer.disconnect(); return samples;})).toEqual([]);
    expect(f.state.writes).toEqual([]);
  } finally {releaseOld.resolve(); releaseNew.resolve(); await f.close();}
});

for (const [outcome, code, relation, resultText, versionText] of [
  ['passed', 0, 'match', '命令通过', /验证前后捕获版本一致/],
  ['failed', 17, 'match', '命令失败', /验证前后捕获版本一致/],
  ['passed', 0, 'changed', '命令通过', /版本发生变化|版本已变化|最终版本未被同一/],
]) test(`W2: verification reports ${outcome}, exit ${code} and ${relation} as separate facts`, async ({page}) => {
  const f = await fixture(page);
  const command = 'frozen-command --revision=1';
  f.state.runs[1] = frozenRun(seededRuns[1], command, outcome === 'passed' && relation === 'match' ? 'succeeded' : 'failed');
  const proof = {...emptyEvidence, verification: {outcome, exit_code: code, version_match: relation, reason: 'fixture'}, output: [
    {sequence: 1, stage: 'agent', stream: 'stdout', text: 'agent-only message'},
    {sequence: 2, stage: 'verification', stream: 'stdout', text: 'verified standard output'},
    {sequence: 3, stage: 'verification', stream: 'stderr', text: 'verified standard error'},
  ]};
  const requestStarted = Promise.withResolvers();
  const releaseEvidence = Promise.withResolvers();
  try {
    await page.route('**/runs/alpha-old/evidence', async route => {
      requestStarted.resolve(); await releaseEvidence.promise; await route.fulfill({json: proof});
    });
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-old`);
    await requestStarted.promise;
    const badge = page.getByTestId('run-state');
    await expect(badge).toBeVisible();
    await expect(badge).not.toContainText(/命令通过|版本一致/);
    releaseEvidence.resolve();
    await evidenceNav(page).getByRole('button', {name: '验证', exact: true}).click({timeout: 5000});
    const card = verificationPanel(page);
    await expect(card).toContainText(command);
    await expect(card).toContainText(resultText);
    await expect(card).toContainText(new RegExp(`退出码[\\s·：:]*${code}\\b`));
    await expect(card).toContainText(versionText);
    if (relation === 'changed') await expect(card).not.toContainText('验证前后捕获版本一致');
    if (outcome === 'failed') {
      for (const [stream, saved] of [['stdout', 'verified standard output'], ['stderr', 'verified standard error']]) {
        await card.getByText(`验证 ${stream}`, {exact: true}).click();
        await expect(card.getByText(saved, {exact: true})).toBeVisible();
      }
      await expect(card).not.toContainText('agent-only message');
    }
    expect(f.state.writes).toEqual([]);
  } finally {releaseEvidence.resolve(); await f.close();}
});

test('W2: stages use frozen inputs and keep the selected evidence view through polling without a write', async ({page}) => {
  const f = await fixture(page);
  f.state.runs[1] = frozenRun(seededRuns[1], 'inspect-old-frozen-command');
  f.state.evidence['alpha-old'] = {...emptyEvidence,
    stages: [{stage: 'agent', facts: {exit_code: 0, trigger: 'natural_exit'}}],
    output: [{sequence: 1, stage: 'agent', stream: 'stdout', text: 'agent output from this attempt'}],
  };
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-old`);
    const current = page.getByTestId('current-phase');
    await showDiagnostics(page);
    for (const phase of ['准备', '执行', '验证', '人工审核', '交付']) {
      const button = stageButton(page, phase);
      await button.click({timeout: 5000});
      await expect(button).toHaveAttribute('aria-current', /^(true|step|location|page)$/);
      await expect(stagePanel(page)).toBeVisible();
      await expect(current).toContainText('验证');
      if (phase === '准备') {
        await expect(stagePanel(page)).toContainText('Alpha first frozen goal');
        await expect(stagePanel(page)).toContainText(alpha.repository_path);
        await expect(stagePanel(page)).not.toContainText('snapshot current task');
      }
      if (phase === '执行') {
        await stagePanel(page).getByText('agent · 已记录阶段事实', {exact: true}).click();
        await expect(stagePanel(page)).toContainText('natural_exit', {useInnerText: true});
      }
    }
    const tabs = evidenceNav(page);
    for (const name of ['概览', '变更', '验证', '输出', '交付']) {
      await tabs.getByRole('button', {name, exact: true}).click();
      await expect(tabs.getByRole('button', {name, exact: true})).toHaveAttribute('aria-current', /^(true|location|page)$/);
    }
    const verify = tabs.getByRole('button', {name: '验证', exact: true});
    await verify.click();
    f.state.evidence['alpha-old'] = {...f.state.evidence['alpha-old'], verification: {outcome: 'failed', exit_code: 4, version_match: 'unknown'}};
    await expect(verificationPanel(page)).toContainText('命令失败');
    await expect(verify).toHaveAttribute('aria-current', /^(true|location|page)$/);
    expect(selection(page).get('run')).toBe('alpha-old');
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

for (const [width, height] of [[1280, 720], [1440, 900]]) test(`W2: keyboard review of same-name files, long lines and opaque patches at ${width}px`, async ({page}, info) => {
  const f = await fixture(page);
  const run = frozenRun(seededRuns[0], 'check-summary', 'waiting_review', 'review');
  const first = `diff --git a/src/a/index.ts b/src/a/index.ts\n--- a/src/a/index.ts\n+++ b/src/a/index.ts\n@@ -1 +1 @@\n-old\n+${'x'.repeat(8000)}END_1\n`;
  const second = 'diff --git a/src/b/index.ts b/src/b/index.ts\n--- a/src/b/index.ts\n+++ b/src/b/index.ts\n@@ -1 +1 @@\n---before\n+++after\n';
  const binary = 'diff --git a/icon 2.bin b/icon 2.bin\nGIT binary patch\nliteral 4\nz9=<opaque>&@@\n';
  const rename = 'diff --git a/old entry.ts b/new entry.ts\nsimilarity index 100%\nrename from old entry.ts\nrename to new entry.ts\n';
  const diff = first + second + binary + rename;
  const artifact = {run_id: run.id, id: 'fixture-package', type: 'change_package', sha256: 'd'.repeat(64)};
  f.state.tasks[0].state = 'review';
  f.state.runs[0] = run;
  f.state.evidence[run.id] = {...emptyEvidence, verification: {outcome: 'passed', version_match: 'changed', exit_code: 0}};
  f.state.reviews[run.id] = {package: artifact, artifacts: [{artifact, status: 'healthy'}], blockers: ['版本变化'], actions: ['reject'], decision: null, diff, last_check: null, delivery_integrity: null};
  try {
    await page.setViewportSize({width, height});
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${run.id}`);
    const code = page.getByTestId('review-diff');
    const firstFile = page.getByRole('radio', {name: /src\/a\/index.ts/});
    await expect(firstFile).toBeChecked();
    await expect(page.getByTestId('verification-result')).toContainText('最终版本未被同一结果证明');
    await expect(page.getByRole('button', {name: '重新检查并接受'})).toBeDisabled();
    await page.screenshot({path: info.outputPath(`overview-${width}.png`)});
    await expect(page.getByTestId('frozen-goal')).toBeInViewport();
    await expect(page.getByLabel('查看版本', {exact: true})).toBeInViewport();
    await expect(page.getByTestId('verification-result')).toBeInViewport();
    await expect(taskLink(page, beta.goal)).toBeInViewport();
    await expect(page.getByRole('button', {name: '开始演示'})).toBeInViewport();
    expect(await code.textContent()).toBe(first.slice(first.indexOf('@@')));
    expect(await page.locator('main').innerText()).not.toMatch(/diff --git|SHA-256|fixture-package|仓库/);
    expect(await code.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await firstFile.focus();
    await page.keyboard.press('Tab');
    await expect(code).toBeFocused();
    await page.keyboard.press('Control+End');
    await expect(code.getByText(/END_1/)).toBeInViewport();
    await expect.poll(() => code.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(2);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', {name: /src\/b\/index.ts/})).toBeChecked();
    expect(await code.textContent()).toBe(second.slice(second.indexOf('@@')));
    await expect(code.locator('.diff-add')).toHaveText('+++after');
    await expect(code.locator('.diff-remove')).toHaveText('---before');
    await page.screenshot({path: info.outputPath(`review-${width}.png`)});
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', {name: /icon 2.bin/})).toBeChecked();
    await expect(code).toContainText('二进制文件');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', {name: /old entry.ts.*new entry.ts/})).toBeChecked();
    await expect(code).toContainText('重命名');
    await expect(page.getByRole('radio', {name: /[+−]0/})).toHaveCount(0);
    await page.getByRole('button', {name: '查看原始记录'}).press('Enter');
    expect(await code.textContent()).toBe(diff);
    await page.getByRole('button', {name: '按文件查看'}).press('Enter');
    await expect(code).toContainText('重命名');
    await expect(page.getByTestId('run-id')).toHaveText(run.id);
    await expect(page.getByRole('button', {name: '重新检查并接受'})).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W2: captured file entries and raw diffs stay distinct from the sealed review diff', async ({page}, testInfo) => {
  const f = await fixture(page);
  const run = frozenRun(seededRuns[1], 'verify-review-candidate', 'waiting_review', 'review');
  run.input_snapshot.execution = {review_identity: 'fixture-profile'};
  f.state.runs[1] = run;
  const unusualPath = '源目录/odd "quote" & <tag>.txt';
  const rawDiff = 'GIT binary patch\nliteral 4\nz9=fixture <opaque>&@@\n';
  const sealed = 'sealed review content independent of the current workspace\n<opaque hunk>\n';
  const version = {baseRevision: 'a'.repeat(40), headRevision: 'b'.repeat(40), objectFormat: 'sha1', manifestSha256: 'c'.repeat(64), ignoredPolicy: 'fixture'};
  f.state.evidence[run.id] = {...emptyEvidence, captures: [
    {point: 'before', version: {...version, resultTreeHash: '1'.repeat(40), entries: [{op: 'delete', path: unusualPath}], diff: rawDiff}},
    {point: 'after', version: {...version, resultTreeHash: '2'.repeat(40), entries: [], diff: ''}},
  ]};
  const artifact = {run_id: run.id, id: 'sealed-alpha-package', type: 'change_package', sha256: 'd'.repeat(64)};
  f.state.reviews[run.id] = {package: artifact, artifacts: [{artifact, status: 'healthy'}], blockers: [], actions:['accept','reject'], decision: null, diff: sealed, last_check: null, delivery_integrity: null};
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${run.id}`);
    await evidenceNav(page).getByRole('button', {name: '变更', exact: true}).click({timeout: 5000});
    const finalDiff = page.getByTestId('review-diff');
    await expect(finalDiff).toBeVisible();
    expect(await finalDiff.textContent()).toBe(sealed);
    await expect(page.getByRole('region', {name: '交付物审核'})).toContainText(artifact.id);
    await expect(page.getByRole('region', {name: '交付物审核'})).toContainText(artifact.sha256);
    for (const [label, hash] of [['验证前捕获', '1'.repeat(40)], ['验证后捕获', '2'.repeat(40)]]) {
      const summary = page.locator('summary').filter({hasText: label});
      const capture = page.locator('details').filter({has: summary}).last();
      if (await capture.getAttribute('open') === null) await summary.click();
      await expect(capture.getByText(hash, {exact: true})).toBeVisible();
      for (const id of [version.baseRevision, version.headRevision, version.manifestSha256]) {
        await expect(capture.getByText(id, {exact: true})).toBeVisible();
      }
      if (label === '验证前捕获') {
        await expect(capture.getByText(unusualPath, {exact: true})).toBeVisible();
        expect(await capture.locator('pre').filter({hasText: 'GIT binary patch'}).textContent()).toBe(rawDiff);
      } else await expect(capture).toContainText(/没有文件变更|无文件变更|无变更/);
    }
    await page.setViewportSize({width: 1440, height: 1000});
    await page.screenshot({path: testInfo.outputPath('w2-sealed-and-captured-diffs.png'), fullPage: true});
    f.state.reviews[run.id] = {...f.state.reviews[run.id], actions:[], diff: null, artifacts: [{artifact, status: 'missing'}]};
    await expect(finalDiff).toHaveCount(0);
    await expect(page.getByText(/封存变更尚不可读取|封存变更不可读|封存 Diff 不可读/).first()).toBeVisible();
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W2: delivery inspection preserves acceptance and marks integrity unknown when either current read fails', async ({page}) => {
  const f = await fixture(page);
  const run = frozenRun(seededRuns[1], 'verify-accepted-candidate', 'completed', 'complete');
  run.input_snapshot.execution = {review_identity: 'fixture-profile'};
  f.state.runs[1] = run;
  const artifact = {run_id: run.id, id: 'accepted-alpha-package', type: 'change_package', sha256: 'a'.repeat(64)};
  f.state.reviews[run.id] = {
    package: artifact, artifacts: [{artifact, status: 'healthy'}], diff: 'accepted change', actions:['download','cleanup'], blockers: [], last_check: null,
    decision: {run_id: run.id, decision: 'accept', decided_at: '2026-11-06T02:00:00Z',
      change_package_artifact_id: artifact.id, change_package_sha256: artifact.sha256},
    delivery_integrity: {value: 'healthy', reasonCodes: [], checkedAt: '2026-11-06T02:01:00Z'},
  };
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${run.id}`);
    await showDiagnostics(page);
    await stageButton(page, '交付').click();
    const stage = stagePanel(page);
    const review = page.getByRole('region', {name: '交付物审核', exact: true});
    const integrity = review.getByTestId('delivery-integrity');
    const download = review.getByRole('button', {name: '检查并下载交付物', exact: true});
    await expect(stage).toContainText(artifact.id);
    await expect(stage).toContainText('已接受交付物');
    await expect(review.getByTestId('review-decision')).toHaveText('已接受交付物');
    await expect(stage).toContainText('交付物完整性 · 完整');
    await expect(integrity).toContainText('当前封存对象完整');
    for (const path of ['/api/activity', `/api/runs/${run.id}/review`]) {
      const url = `${f.service.origin}${path}`;
      const failRead = route => route.request().method() === 'GET'
        ? route.fulfill({status: 503, json: {message: 'fixture read unavailable'}}) : route.fallback();
      await page.route(url, failRead);
      await expect(stage).toContainText('当前交付完整性无法确认');
      await expect(integrity).toContainText('当前交付完整性无法确认');
      await expect(stage).not.toContainText('交付物完整性 · 完整');
      await expect(integrity).not.toContainText('当前封存对象完整');
      await expect(stage).toContainText('已接受交付物');
      await expect(review.getByTestId('review-decision')).toHaveText('已接受交付物');
      await expect(download).toBeDisabled();
      await page.unroute(url, failRead);
      await expect(stage).toContainText('交付物完整性 · 完整');
      await expect(integrity).toContainText('当前封存对象完整');
      await expect(download).toBeEnabled();
    }
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

for (const [phase, stage, reason, output, view] of [
  ['test', 'verification', 'verification_command_exit', 'Expected 2 tests, received 1', '验证'],
  ['agent', 'agent', 'agent_not_successful', 'Agent transport failed during checkout', '输出'],
]) test(`W3: a failed ${stage} opens its recorded diagnostic without another click`, async ({page}) => {
  const f = await fixture(page);
  const run = frozenRun(seededRuns[1], 'check-only-this-revision', 'failed', phase);
  run.terminal_reason = reason;
  f.state.runs[1] = run;
  f.state.evidence[run.id] = {...emptyEvidence,
    verification: stage === 'verification'
      ? {outcome: 'failed', exit_code: 17, version_match: 'match', reason}
      : {outcome: 'error', exit_code: null, version_match: 'unknown', reason},
    stages: [{stage, facts: {trigger: 'exited', exit_code: 17}}],
    output: [{sequence: 1, stage, stream: 'stderr', text: output}],
  };
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${run.id}`);
    const result = page.getByRole('region', {name: '运行结果', exact: true});
    await expect(result).toContainText(reason, {useInnerText: true});
    await expect(evidenceNav(page).getByRole('button', {name: view, exact: true})).toHaveAttribute('aria-current', 'page');
    await expect(result).toContainText(output, {useInnerText: true});
    await expect(result).not.toContainText('命令通过', {useInnerText: true});
    await expect(page.getByTestId('next-step')).toBeVisible();
    await evidenceNav(page).getByRole('button', {name: '概览', exact: true}).click();
    await page.waitForResponse(response => new URL(response.url()).pathname === `/api/runs/${run.id}/evidence`);
    await expect(evidenceNav(page).getByRole('button', {name: '概览', exact: true})).toHaveAttribute('aria-current', 'page');
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W3: a failed package replay preserves the successful verification result for its captured version', async ({page}) => {
  const f = await fixture(page);
  const run = frozenRun(seededRuns[1], 'verify-before-seal', 'failed', 'test');
  run.terminal_reason = 'package_check_failed';
  run.input_snapshot.execution = {review_identity: 'fixture-profile'};
  f.state.runs[1] = run;
  const review = sealedReview(run);
  f.state.reviews[run.id] = review;
  f.state.evidence[run.id] = {...emptyEvidence,
    verification: {outcome: 'passed', exit_code: 0, version_match: 'match', reason: 'verification_command_exit'},
  };
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${run.id}`);
    const result = page.getByRole('region', {name: '运行结果', exact: true});
    await expect(result).toContainText(/封(?:包|存).{0,12}(?:检查|重放).{0,8}(?:失败|未通过)/, {useInnerText: true});
    await expect(result).toContainText('package_check_failed', {useInnerText: true});
    const card = verificationPanel(page);
    await expect(card).toContainText('verify-before-seal');
    await expect(card).toContainText('命令通过');
    await expect(card).toContainText(/退出码\s*0/);
    await expect(card).toContainText('验证前后捕获版本一致');
    await expect(result).not.toContainText(/命令失败|验证命令未通过/, {useInnerText: true});
    await showDiagnostics(page);
    await stageButton(page, '交付').click();
    await expect(stagePanel(page)).toContainText(review.package.id);
    await expect(stagePanel(page)).toContainText(review.package.sha256);
    await expect(stagePanel(page)).toContainText('重放检查未通过');
    await stageButton(page, '验证').click();
    for (const name of ['概览', '交付']) {
      await evidenceNav(page).getByRole('button', {name, exact: true}).click();
      await expect(result).toContainText(review.package.id);
      await expect(result).not.toContainText('尚无封存交付物');
      await expect(result.getByRole('button', {name: /接受交付物|拒绝本次结果|检查并下载/})).toHaveCount(0);
    }
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('terminal package history distinguishes an unreadable record from a confirmed empty record', async ({page}) => {
  const f = await fixture(page);
  const run = frozenRun(seededRuns[1], 'verify', 'interrupted', 'test');
  run.terminal_reason = 'resource_unknown';
  run.input_snapshot.execution = {review_identity: 'fixture-profile'};
  f.state.runs[1] = run;
  f.state.reviews[run.id] = {...sealedReview(run), actions:[], package: null, artifacts: [], diff: null};
  let reviewAvailable = false;
  await page.route(`**/api/runs/${run.id}/review`, route => reviewAvailable
    ? route.fallback() : route.fulfill({status: 503, json: {message: 'fixture read unavailable'}}));
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${run.id}`);
    await showDiagnostics(page);
    await stageButton(page, '交付').click();
    await expect(stagePanel(page)).toContainText('当前封包记录无法确认');
    await expect(stagePanel(page)).not.toContainText('尚无封存交付物');
    reviewAvailable = true;
    await expect(stagePanel(page)).toContainText('尚无封存交付物');
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

function sealedReview(run, accepted = false) {
  const artifact = {run_id: run.id, id: `package-${run.id}`, type: 'change_package', sha256: 'c'.repeat(64)};
  return {package: artifact, artifacts: [{artifact, status: 'healthy'}], diff: `sealed diff for ${run.id}`,
    last_check: {drift: 'clear'}, blockers: [], actions: accepted ? ['download','cleanup'] : ['accept','reject'],
    decision: accepted ? {decision: 'accept', run_id: run.id, decided_at: '2026-11-06T01:30:00Z', change_package_artifact_id: artifact.id, change_package_sha256: artifact.sha256} : null,
    delivery_integrity: accepted ? {value: 'healthy', reasonCodes: []} : null,
  };
}

async function interruptGlobalRead(page) {
  const url = '**/api/activity';
  const fail = route => route.fulfill({status: 503, json: {message: 'Resource inventory unavailable'}});
  await page.route(url, fail);
  await expect(page.getByTestId('current-resource')).toContainText('无法确认');
  return async () => {
    const nextRead = page.waitForResponse(r => new URL(r.url()).pathname === '/api/activity' && r.ok());
    await page.unroute(url, fail);
    await nextRead;
    await expect(page.getByTestId('current-resource')).not.toContainText('无法确认');
  };
}

test('W3: stale global reads block Start across tasks and history while explicit Cancel stays reachable', async ({page}) => {
  const f = await fixture(page);
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-new`);
    const start = page.getByRole('button', {name: '开始演示', exact: true});
    const history = page.getByLabel('查看版本', {exact: true});
    await expect(start).toBeEnabled();
    const restore = await interruptGlobalRead(page);
    await taskLink(page, beta.goal).click();
    await expect(start).toBeDisabled();
    await taskLink(page, alpha.goal).click();
    await history.selectOption('alpha-old');
    await expect(page.getByTestId('frozen-goal')).toHaveText('Alpha first frozen goal');
    await expect(start).toBeDisabled();
    await restore();
    await expect(start).toBeEnabled();
    expect(f.state.writes).toEqual([]);

    f.state.runs[2] = {...seededRuns[2], execution_mode: 'real', state: 'running', phase: 'agent', terminal_reason: null};
    f.state.lock = {run_id: 'beta-old', task_id: beta.id, facts: {resource_state: 'unknown'}};
    await expect(page.getByTestId('current-resource')).toContainText('Beta frozen goal');
    await interruptGlobalRead(page);
    await taskLink(page, beta.goal).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    const cancel = page.getByRole('button', {name: '请求取消 Codex', exact: true});
    await expect(cancel).toBeEnabled();
    await expect(start).toBeDisabled();
    await cancel.click();
    await expect(page.getByTestId('cancel-status')).toContainText('停止未确认');
    expect(f.state.writes.map(({method, path}) => [method, path])).toEqual([['POST', '/api/runs/beta-old/cancel']]);
  } finally {await f.close();}
});

test('W3: freshly loaded review records cannot reopen decisions or delivery during global read loss', async ({page}) => {
  const f = await fixture(page);
  const candidate = frozenRun(seededRuns[0], 'verify-candidate', 'waiting_review', 'review');
  const accepted = frozenRun(seededRuns[1], 'verify-delivered', 'completed', 'complete');
  f.state.runs = [candidate, accepted, seededRuns[2]];
  f.state.reviews[candidate.id] = sealedReview(candidate);
  f.state.reviews[accepted.id] = sealedReview(accepted, true);
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${candidate.id}`);
    const accept = page.getByRole('button', {name: '接受交付物', exact: true});
    const reject = page.getByRole('button', {name: '拒绝本次结果', exact: true});
    const download = page.getByRole('button', {name: '检查并下载交付物', exact: true});
    const history = page.getByLabel('查看版本', {exact: true});
    await expect(accept).toBeEnabled();
    await expect(reject).toBeEnabled();
    const restore = await interruptGlobalRead(page);
    await taskLink(page, beta.goal).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await taskLink(page, alpha.goal).click();
    await history.selectOption(candidate.id);
    await expect(page.getByTestId('review-diff')).toHaveText(`sealed diff for ${candidate.id}`);
    await expect(accept).toBeDisabled();
    await expect(reject).toBeDisabled();
    await history.selectOption(accepted.id);
    await expect(page.getByTestId('review-decision')).toHaveText('已接受交付物');
    await expect(download).toBeDisabled();
    await expect(page.getByTestId('delivery-integrity')).toContainText('无法确认');
    await restore();
    await expect(download).toBeEnabled();
    await history.selectOption(candidate.id);
    await expect(accept).toBeEnabled();
    await expect(reject).toBeEnabled();
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W3: download guidance follows revoked and restored actions on a healthy accepted delivery', async ({page}, info) => {
  const f = await fixture(page);
  const accepted = frozenRun(seededRuns[1], 'verify-accepted', 'completed', 'complete');
  f.state.runs[1] = accepted;
  const review = sealedReview(accepted, true);
  f.state.reviews[accepted.id] = review;
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${accepted.id}`);
    const next = page.getByTestId('review-next-step');
    const download = page.getByRole('button', {name: '检查并下载交付物', exact: true});
    await expect(download).toBeEnabled();
    await expect(next).toContainText('检查并下载');
    f.state.reviews[accepted.id] = {...review, actions: [], blockers: ['当前环境只允许查看历史']};
    await expect(download).toBeDisabled();
    await expect(page.getByRole('button', {name: '清理工作副本'})).toBeDisabled();
    await expect(next).toContainText('当前不可下载');
    await expect(next).not.toContainText('检查并下载');
    await expect(page.getByTestId('delivery-integrity')).toContainText('当前封存对象完整');
    await expect(page.getByTestId('review-decision')).toHaveText('已接受交付物');
    for (const [width, height] of [[1280, 720], [1440, 900]]) {
      await page.setViewportSize({width, height});
      await next.evaluate(node => node.scrollIntoView({block: 'center'}));
      await expect(next).toBeInViewport();
      await expect(download).toBeInViewport();
      await page.screenshot({path: info.outputPath(`permission-after-accept-${width}.png`)});
    }
    f.state.reviews[accepted.id] = {...review, actions: ['download']};
    await expect(download).toBeEnabled();
    await expect(next).toContainText('检查并下载');
    await expect(page.getByTestId('review-decision')).toHaveText('已接受交付物');
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W3: a different Run holds the lock while an accepted history stays readable, including later damage', async ({page}) => {
  const f = await fixture(page);
  const accepted = frozenRun(seededRuns[1], 'verify-frozen-after-lock', 'completed', 'complete');
  f.state.runs[1] = accepted;
  f.state.runs[2] = {...seededRuns[2], execution_mode: 'real', state: 'interrupted', phase: 'agent', terminal_reason: 'resource_unknown'};
  f.state.reviews[accepted.id] = sealedReview(accepted, true);
  f.state.lock = {run_id: 'beta-old', task_id: beta.id, facts: {resource_state: 'unknown'}};
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${accepted.id}`);
    const download = page.getByRole('button', {name: '检查并下载交付物', exact: true});
    await expect(page.getByTestId('current-resource')).toContainText('Beta frozen goal');
    await expect(page.getByTestId('historical-resource')).toContainText('当时已确认安全');
    await expect(page.getByTestId('review-diff')).toHaveText(`sealed diff for ${accepted.id}`);
    await expect(page.getByTestId('delivery-integrity')).toContainText('当前封存对象完整');
    await expect(download).toBeDisabled();
    await expect(page.getByRole('button', {name: '开始演示', exact: true})).toBeDisabled();
    f.state.reviews[accepted.id] = {...f.state.reviews[accepted.id], actions: [], delivery_integrity: {value: 'corrupt', reasonCodes: ['HASH_MISMATCH']}};
    await expect(page.getByTestId('delivery-integrity')).toContainText('当前交付物损坏');
    await showDiagnostics(page);
    await expect(stagePanel(page)).toContainText('损坏');
    await expect(page.getByTestId('review-decision')).toHaveText('已接受交付物');
    await expect(download).toBeDisabled();
    await page.getByRole('button', {name: '查看占用中的工作', exact: true}).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('engineering logs resume at the last sequence and finish with the last entry', async ({page}) => {
  const f = await fixture(page);
  const run = f.state.runs[0];
  run.state = 'running';
  run.phase = 'agent';
  const log = (sequence, message) => ({sequence, message, run_id:run.id, created_at:run.created_at});
  const cursors = [];
  const entries = [log(1, 'first line')];
  await page.route('**/api/runs/alpha-new/logs*', async route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    cursors.push(after);
    await route.fulfill({json:entries.filter(entry=>entry.sequence>after)});
  });
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${run.id}`);
    await expect.poll(()=>cursors.includes(1)).toBe(true);
    entries.push(log(2,'last line'));
    run.state='succeeded';
    run.phase='complete';
    const logView=page.getByRole('log',{includeHidden:true});
    await expect(logView).toContainText('last line');
    await expect(logView.locator('p')).toHaveCount(2);
    const reads=f.state.reads;
    await expect.poll(()=>f.state.reads).toBeGreaterThan(reads+2);
    const total=cursors.length;
    await expect.poll(()=>f.state.reads).toBeGreaterThan(reads+5);
    expect(cursors).toHaveLength(total);
  } finally {await f.close();}
});

test('review actions follow server facts even when explanatory text changes', async ({page}) => {
  const f = await fixture(page);
  const run = frozenRun(seededRuns[0], 'candidate', 'waiting_review', 'review');
  f.state.runs[0] = run;
  const review = {...sealedReview(run), actions: ['accept', 'reject'], blockers: ['稍后还会核对文件。']};
  f.state.reviews[run.id] = review;
  f.state.evidence[run.id] = {...emptyEvidence, verification: {outcome: 'passed', exit_code: 0, version_match: 'match'}};
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${run.id}`);
    const accept = page.getByRole('button', {name:'接受交付物', exact:true});
    const reject = page.getByRole('button', {name:'拒绝本次结果', exact:true});
    await expect(accept).toBeEnabled();
    await expect(reject).toBeEnabled();
    f.state.reviews[run.id] = {...review, actions: ['reject'], blockers: []};
    await expect(accept).toBeDisabled();
    await expect(reject).toBeEnabled();
    f.state.reviews[run.id] = {...review, actions: [], blockers: ['当前只读。']};
    await expect(reject).toBeDisabled();
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W3: rechecking previous drift, rejecting changed versions and blocking unreadable packages honor distinct rules', async ({page}) => {
  const f = await fixture(page);
  const run = frozenRun(seededRuns[0], 'verify-candidate', 'waiting_review', 'review');
  f.state.runs[0] = run;
  const drift = '上次检查存在漂移或无法确认，接受或下载前将重新检查';
  const changed = '验证前后版本不一致，拒绝后创建新的执行';
  const oldGate = '当前 G2 未开放；已封存历史只读';
  const review = {...sealedReview(run), blockers: [drift], last_check: {drift: 'detected'}};
  f.state.reviews[run.id] = review;
  f.state.evidence[run.id] = {...emptyEvidence, verification: {outcome: 'passed', exit_code: 0, version_match: 'match'}};
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${run.id}`);
    const panel = page.getByRole('region', {name: '交付物审核'});
    const accept = panel.getByRole('button', {name: '重新检查并接受', exact: true});
    const reject = panel.getByRole('button', {name: '拒绝本次结果', exact: true});
    await expect(panel).toContainText(drift);
    await expect(accept).toBeEnabled();
    await expect(reject).toBeEnabled();
    f.state.evidence[run.id].verification.version_match = 'changed';
    f.state.reviews[run.id] = {...review, actions:['reject'], blockers: [drift, changed]};
    await expect(panel).toContainText(changed);
    await expect(accept).toBeDisabled();
    await expect(reject).toBeEnabled();
    f.state.reviews[run.id] = {...review, actions:[], blockers: [oldGate, drift, changed]};
    await expect(panel).toContainText(oldGate);
    await expect(accept).toBeDisabled();
    await expect(reject).toBeDisabled();
    f.state.reviews[run.id] = {...review, actions:[], blockers: ['封存对象校验失败', drift, changed], diff: null,
      artifacts: [{artifact: review.package, status: 'corrupt'}]};
    await expect(panel).toContainText('成果包损坏');
    await expect(accept).toBeDisabled();
    await expect(reject).toBeDisabled();
    await expect(page.getByTestId('review-diff')).toHaveCount(0);
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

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
      await expect.poll(async () => {
        const response = await page.request.get(`${service.origin}/api/runs/${run.id}`);
        return (await response.json()).state;
      }, {timeout: 15000}).toBe('succeeded');
      return run;
    };
    const first = await start();
    task = await write('PATCH', `/api/tasks/${task.id}`, taskInput('snapshot second task', 'C:/fixture/alpha'));
    const second = await start();
    await page.goto(`${service.origin}/#task=${task.id}&run=${second.id}`);
    await page.keyboard.press('Control+k');
    const finder = page.getByRole('dialog',{name:'查找工作'});
    await finder.getByRole('searchbox').fill(task.repository_path);
    await expect(finder.getByRole('row')).toHaveCount(1);
    await expect(finder).toContainText(task.goal);
    await expect(finder).not.toContainText(other.goal);
    await finder.getByRole('searchbox').fill('snapshot');
    await expect(finder.getByRole('row')).toHaveCount(1);
    await expect(finder).toContainText(task.goal);
    await page.keyboard.press('Escape');
    await page.getByLabel('查看版本', {exact: true}).selectOption(first.id);
    await expect(page.getByTestId('frozen-goal')).toHaveText(first.input_snapshot.task.goal);
    await expect(page.getByTestId('run-state')).toHaveText('模拟成功');
    await expect(page.getByRole('region', {name: '运行结果', exact: true})).toBeVisible();
    expect(selection(page).get('run')).toBe(first.id);
    await page.keyboard.press('Control+k');
    await finder.getByRole('searchbox').fill('no matching task');
    await expect(finder.getByRole('row')).toHaveCount(0);
    await page.keyboard.press('Escape');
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
    await expect(page.getByText('这一版不属于当前工作', {exact: true})).toBeVisible();
    await expect(page.getByTestId('frozen-goal')).toHaveCount(0);
    await expect(page.getByTestId('snapshot')).toHaveCount(0);
    await expect(page.getByRole('region', {name: '运行结果', exact: true})).toHaveCount(0);
    const writes = page.getByRole('button', {name: /^(开始演示|启动 Codex|请求取消 (Run|Codex)|接受交付物|重新检查并接受|拒绝本次结果|检查并下载交付物|保存修改)$/});
    for (const button of await writes.all()) await expect(button).toBeDisabled();
    await page.getByRole('button', {name: '打开这版所属的工作', exact: true}).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await expect(page.getByTestId('frozen-goal')).toHaveText('Beta frozen goal');
    expect(selection(page).get('task')).toBe(beta.id); expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

test('W1: a filtered-out review releases other tasks, blocks its own task and keeps unknown locks reachable', async ({page}) => {
  const f = await fixture(page);
  f.state.runs[2] = {...f.state.runs[2], execution_mode: 'real', state: 'waiting_review', phase: 'review', input_snapshot: {...f.state.runs[2].input_snapshot, execution: {review_identity: 'ui-only'}, verification: {requested_command: 'DO_NOT_EXECUTE'}}};
  f.state.evidence['beta-old'] = {...emptyEvidence, verification: {outcome: 'passed', exit_code: 0, version_match: 'match'}};
  f.state.reviews['beta-old'] = {actions:['accept','reject'], package: {id: 'package-beta', sha256: 'b'.repeat(64)}, decision: null, artifacts: [{artifact: {type: 'change_package'}, status: 'healthy'}], blockers: [], diff: 'Beta sealed diff', last_check: {drift: 'clear'}, delivery_integrity: null};
  try {
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=alpha-old`);
    await page.keyboard.press('Control+k');
    const finder = page.getByRole('dialog',{name:'查找工作'});
    await finder.getByRole('searchbox').fill(alpha.repository_path + ' snapshot');
    await expect(finder.getByRole('row')).toHaveCount(1);
    await expect(finder).not.toContainText(beta.goal);
    await page.keyboard.press('Escape');
    expect(f.state.lock).toBeNull();
    await expect(page.getByRole('button', {name: '开始演示', exact: true})).toBeEnabled();
    await expect(page.getByText('共 1 项待验收', {exact:true})).toBeVisible();
    await page.getByRole('button', {name: /查看(?:进行中的工作|待验收版本)/}).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await expect(page.locator('.review-queue')).toHaveCount(0);
    await expect(page.getByRole('button', {name: '开始演示', exact: true})).toBeDisabled();
    await expect(page.getByText('请先验收这项工作的待处理版本。')).toBeVisible();
    await expect(page.getByTestId('frozen-goal')).toHaveText('Beta frozen goal');
    await expect(page.getByTestId('current-phase')).toContainText('人工审核');
    await expect(page.getByTestId('verification-result')).toContainText('验证前后捕获版本一致');
    await expect(page.getByTestId('next-step')).toContainText('人工决定');
    await expect(page.getByRole('region', {name: '交付物审核'})).toBeVisible();
    await taskLink(page, alpha.goal).click();
    f.state.runs[2] = {...f.state.runs[2], state: 'interrupted', phase: 'agent'};
    f.state.lock = {run_id: 'beta-old', task_id: null, facts: {resource_state: 'unknown', resource_lock: 'held'}};
    await expect(page.getByTestId('current-resource')).toContainText('持锁');
    await expect(page.getByRole('button', {name: '开始演示', exact: true})).toBeDisabled();
    await page.getByRole('button', {name: '查看占用中的工作', exact: true}).click();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await expect(page.getByTestId('run-state')).toHaveText('停止状态未知 · 资源保持锁定');
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});

for(const width of [1280,1440]) test('W1: two pending reviews of older revisions stay selectable at '+width, async({page},info)=>{
  const f=await fixture(page);
  const first=frozenRun(seededRuns[1],'one','waiting_review','review');
  const second=frozenRun(seededRuns[2],'two','waiting_review','review');
  f.state.runs=[first,second];
  for (const run of f.state.runs) f.state.reviews[run.id]=sealedReview(run);
  try {
    await page.setViewportSize({width,height:width===1280?720:900});
    await page.goto(f.service.origin+'/');
    await expect(page.getByText('共 2 项待验收',{exact:true})).toBeVisible();
    await page.goto(`${f.service.origin}/#task=${alpha.id}&run=${first.id}`);
    const accept=page.getByRole('button',{name:'接受交付物',exact:true});
    const start=page.getByRole('button',{name:'开始演示',exact:true});
    await expect(accept).toBeEnabled();
    await expect(start).toBeDisabled();
    await page.getByRole('button',{name:/待我处理/}).click();
    await expect(page.getByRole('dialog',{name:'查找工作'}).getByRole('row')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(taskLink(page,alpha.goal)).toBeVisible();
    await expect(taskLink(page,beta.goal)).toBeVisible();
    await expect(page.getByText('另有 1 项待验收',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:/查看待验收版本 · Beta frozen goal/}).press('Enter');
    await expect(page.getByTestId('run-id')).toHaveText(second.id);
    await expect(page.getByText('另有 1 项待验收',{exact:true})).toBeVisible();
    await expect(accept).toBeEnabled();
    await expect(start).toBeDisabled();
    await page.screenshot({path:info.outputPath('waiting-pair.png')});
    await page.getByRole('button',{name:/查看待验收版本 · Alpha first frozen goal/}).press('Enter');
    await expect(page.getByTestId('run-id')).toHaveText(first.id);
    f.state.runs[1]={...second,state:'running',phase:'agent',execution_mode:'mock'};
    await expect(accept).toBeDisabled();
    await expect(page.getByText('其他工作正在执行，结束后再处理这一版。')).toBeVisible();
    expect(f.state.writes).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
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

async function firstStartWithDelayedResponse(page) {
  const f = await fixture(page);
  f.state.runs = f.state.runs.filter(run => run.task_id !== alpha.id);
  const response = Promise.withResolvers();
  const started = makeRun('alpha-first', alpha, alpha.goal);
  started.input_snapshot.task = structuredClone(alpha);
  try {
    await page.route(`**/api/tasks/${alpha.id}/runs`, async route => {
      f.state.writes.push({method: route.request().method(), path: new URL(route.request().url()).pathname});
      await response.promise;
      f.state.runs.unshift(started);
      await route.fulfill({status: 201, json: {run: started, replay: false}});
    });
    await page.goto(`${f.service.origin}/#task=${alpha.id}`);
    await page.getByRole('button', {name: '开始演示', exact: true}).click();
    await expect.poll(() => f.state.writes.length).toBe(1);
    return {...f, started, release: response.resolve};
  } catch (err) {
    response.resolve(); await f.close(); throw err;
  }
}

test('V1: a late start response keeps the current draft available for save and continue', async ({page}) => {
  const f = await firstStartWithDelayedResponse(page);
  try {
    const nextGoal = 'Goal edited after starting';
    await edit(page, nextGoal);
    f.release();
    await expect(unsaved(page)).toBeVisible();
    await expect(unsaved(page).getByRole('button')).toHaveText(['留在当前任务', '放弃修改', '保存并继续']);
    await expect(page.getByLabel('目标', {exact: true})).toHaveValue(nextGoal);
    expect(selection(page).get('run')).toBeNull();
    await unsaved(page).getByRole('button', {name: '保存并继续', exact: true}).click();
    await expect(page.getByTestId('run-id')).toHaveText(f.started.id);
    await expect(page.getByTestId('frozen-goal')).toHaveText(alpha.goal);
    await expect(taskLink(page, nextGoal)).toBeVisible();
    expect(f.state.writes.map(({method, path}) => [method, path])).toEqual([
      ['POST', `/api/tasks/${alpha.id}/runs`], ['PATCH', `/api/tasks/${alpha.id}`],
    ]);
  } finally {f.release(); await f.close();}
});

test('V1: a late start response leaves a draft on another task in place', async ({page}) => {
  const f = await firstStartWithDelayedResponse(page);
  try {
    await requestTask(page, beta.id, 'beta-old');
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await edit(page, 'Draft for a different task');
    f.release();
    await expect(page.getByRole('button', {name: '开始演示', exact: true})).toBeVisible();
    await expect(page.getByTestId('run-id')).toHaveText('beta-old');
    await expect(page.getByLabel('目标', {exact: true})).toHaveValue('Draft for a different task');
    await expect(unsaved(page)).not.toBeVisible();
    expect(f.state.writes).toHaveLength(1);
  } finally {f.release(); await f.close();}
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
    await taskLink(page, beta.goal).click();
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
    await expect(page.getByRole('button', {name: '开始演示', exact: true})).toBeDisabled();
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
      await expect(page.getByRole('button', {name: '开始演示', exact: true})).toBeDisabled();
    }
    expect(f.state.writes).toHaveLength(2);
  } finally {await f.close();}
});

test('a failed inventory request cannot leave a sibling in flight across retries', async ({page}) => {
  const f = await fixture(page);
  const held = Promise.withResolvers();
  const started = Promise.withResolvers();
  let tasks = 0, overlap = false;
  const pending = new Set();
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/api/tasks') return;
    if (pending.size) overlap = true;
    pending.add(request);
    tasks++;
  });
  for (const event of ['requestfinished', 'requestfailed']) page.on(event, request => pending.delete(request));
  await page.route('**/api/tasks', async route => {
    started.resolve();
    await held.promise;
    await route.fallback();
  }, {times: 1});
  await page.route('**/api/runs', async route => {
    await started.promise;
    await route.abort();
  }, {times: 1});
  try {
    await page.goto(f.service.origin + '/');
    await expect(page.getByText(/暂时无法连接/)).toBeVisible();
    await expect.poll(() => tasks).toBeGreaterThan(1);
    await expect(taskLink(page, alpha.goal)).toBeVisible();
    expect(overlap).toBe(false);
    expect(f.state.writes).toEqual([]);
  } finally {held.resolve(); await f.close();}
});

test('a late run list never removes the newly started attempt, even briefly', async ({page}) => {
  const f = await startRequestFixture(page);
  const held = Promise.withResolvers();
  const started = Promise.withResolvers();
  const oldRuns = structuredClone(f.state.runs);
  await page.route('**/api/runs', async route => {
    started.resolve();
    await held.promise;
    await route.fulfill({json: oldRuns});
  }, {times: 1});
  try {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await started.promise;
    await f.start.click();
    const id = page.getByTestId('run-id');
    await expect(id).toHaveText('fixture-start-1');
    const original = await id.elementHandle();
    const reads = f.state.reads;
    held.resolve();
    await expect.poll(() => f.state.reads).toBeGreaterThan(reads);
    await expect(id).toHaveText('fixture-start-1');
    expect(await original.evaluate(node => node.isConnected)).toBe(true);
    expect(f.requests).toHaveLength(1);
  } finally {held.resolve(); await f.close();}
});

test('hidden code tabs pause all polls and recover the current attempt on return', async ({page}) => {
  const f = await runningFixture(page);
  const reads = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/')) reads.push(path);
  });
  try {
    await page.clock.install();
    await page.goto(f.service.origin + '/#task=task-alpha&run=alpha-new');
    await expect(page.getByTestId('historical-resource')).toContainText('unknown');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {value: true, configurable: true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    reads.length = 0;
    f.state.runs[0].state = 'cancelled';
    f.state.lock = null;
    await page.clock.fastForward(31000);
    await expect(page.getByTestId('run-state')).toHaveText('Codex 执行中');
    expect(reads).toEqual([]);
    const held = Promise.withResolvers();
    await page.route('**/api/activity', async route => {
      await held.promise;
      await route.fallback();
    }, {times: 1});
    const resumed = page.waitForRequest('**/api/activity');
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await resumed;
    try {
      await expect(page.getByTestId('current-resource')).toContainText('无法确认');
      await expect(page.getByRole('button', {name: '请求取消 Codex'})).toBeEnabled();
    } finally {held.resolve();}
    await expect(page.getByTestId('run-state')).toHaveText('已确认取消');
    expect(f.state.writes).toEqual([]);
  } finally {await f.close();}
});
