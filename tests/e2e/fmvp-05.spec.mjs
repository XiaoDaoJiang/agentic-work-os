import {test,expect} from '@playwright/test';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startTestService} from '../../tools/test-service.mjs';

const task={id:'task-ui',revision:2,state:'ready',goal:'下一次目标',definition_of_done:['下一次标准'],repository_path:'C:/fixture/'+'long-path/'.repeat(30),verification_draft:{command:'DO_NOT_EXECUTE',timeout_seconds:60}};
const run=(id,goal)=>({id,task_id:task.id,state:'succeeded',phase:'complete',execution_mode:'mock',scenario:'success',created_at:'2026-10-19T00:00:00Z',terminal_reason:'mock_success',input_snapshot:{task:{...task,revision:1,goal,definition_of_done:[`${goal}标准`]},schema_version:1}});
const runs=[run('run-first','第一次冻结目标'),run('run-second','第二次冻结目标')];
const emptyEvidence={stages:[],captures:[],output:[],verification:null};
async function fixture(page){
 const service=await startTestService(mkdtempSync(join(tmpdir(),'workos-05-ui-')));
 let savedTask=task;
 const state={hold:null,reviewHold:null,offline:false,reviewOffline:false,detailFailure:'',writeError:'',lock:null,writes:0,reads:0,facts:{resource_state:'safe'},delayedFacts:null,runs,review:null};
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.startsWith('/api/work')) return route.continue();
  if(route.request().method()!=='GET'){
   state.writes++;
   if(state.writeError){await route.fulfill({status:503,json:{message:state.writeError}});return;}
   if(route.request().method()==='PATCH'&&path===`/api/tasks/${task.id}`){savedTask={...savedTask,...route.request().postDataJSON(),revision:savedTask.revision+1};await route.fulfill({json:savedTask});return;}
   if(path.endsWith('/review')){state.review={...state.review,actions:route.request().postDataJSON().decision==='accept'?['download','cleanup']:[],decision:{decision:route.request().postDataJSON().decision,decided_at:'2026-10-19T00:00:00Z'},delivery_integrity:{value:'healthy'}};state.runs=state.runs.map(item=>path.includes(item.id)?{...item,state:'completed',phase:'complete'}:item);await route.fulfill({json:{run:state.runs.find(item=>path.includes(item.id))}});return;}
   await route.fulfill({json:path.endsWith('/cancel')?{...state.runs[0],state:'cancelled'}:task});return;
  }
  if(path==='/api/session'){await route.fulfill({json:{session_token:'ui-only',real_execution:false,accept:false,codex_profile:{reason:'UI fixture，不是真实执行'}}});return;}
  if(state.hold&&['/api/tasks','/api/runs','/api/activity'].includes(path))await state.hold;
  if(path.endsWith('/review')&&state.reviewHold)await state.reviewHold;
  if(state.offline){await route.abort('failed');return;}
  if(path.endsWith('/review')&&state.reviewOffline){await route.abort('failed');return;}
  if(state.detailFailure&&path.endsWith('/'+state.detailFailure)){await route.fulfill({status:503,json:{message:'UI 首次执行证据读取失败'}});return;}
  if(path==='/api/tasks')state.reads++;
  const facts=state.facts;
  if(path.endsWith('/run-first/facts')&&state.delayedFacts)await state.delayedFacts;
  const value=path==='/api/tasks'?[savedTask]:path==='/api/runs'?state.runs:path==='/api/activity'?{lock:state.lock,activeWorkId:null}:path.endsWith('/review')?state.review:path.endsWith('/facts')?facts:path.endsWith('/logs')?[]:emptyEvidence;
  await route.fulfill({json:value});
 });
 return {service,state};
}

test('UI injection: loading, stale history and current lock recover without writes',async({page},info)=>{
 const {service,state}=await fixture(page);let release;state.hold=new Promise(resolve=>release=resolve);
 try{
  await page.goto(`${service.origin}/#task=${task.id}&run=run-first`);
  await expect(page.getByTestId('history-loading')).toBeVisible();
  await expect(page.locator('form')).toHaveCount(0);
  await expect(page.getByText('运行记录将在这里出现',{exact:true})).toHaveCount(0);
  await expect(page.getByText('还没有任务。',{exact:false})).toHaveCount(0);
  release();state.hold=null;
  await expect(page.getByTestId('frozen-goal')).toContainText('第一次冻结目标');
  await expect(page.getByTestId('historical-resource')).toContainText('演示没有真实执行记录');
  await expect(page.getByRole('button',{name:'开始演示',exact:true})).toBeEnabled();
  state.offline=true;
  await expect(page.getByTestId('current-resource')).toContainText('无法确认');
  await expect(page.getByRole('button',{name:'开始演示',exact:true})).toBeDisabled();
  await expect(page.getByTestId('frozen-goal')).toContainText('第一次冻结目标');
  state.lock={run_id:'run-second',task_id:null,facts:{resource_state:'unknown'}};state.offline=false;
  await expect(page.getByTestId('current-resource')).toContainText('当前全局持锁');
  await expect(page.getByRole('alert').filter({hasText:'暂时无法连接'})).toHaveCount(0);
  await page.getByRole('button',{name:'查看占用中的工作'}).click();
  await expect(page.getByTestId('run-id')).toHaveText('run-second');
  state.lock={run_id:null,task_id:task.id,facts:{reason:'before_git_preflight'}};
  await expect(page.getByRole('button',{name:'查看准备中的工作'})).toBeVisible();
  await page.screenshot({path:info.outputPath('preparing-lock.png'),fullPage:true});
  expect(state.writes).toBe(0);
 }finally{release();await page.close();await service.stop();}
});

async function tabTo(page,target){
 for(let index=0;index<70&&!await target.evaluate(node=>node===document.activeElement);index++)await page.keyboard.press('Tab');
 await expect(target).toBeFocused();
}

test('V1 journey: 需处理包含最新失败或中断，恢复后的任务不受旧失败影响', async ({page}) => {
 const {service, state} = await fixture(page);
 const failed = {...runs[0], execution_mode: 'real', state: 'failed', phase: 'agent', terminal_reason: 'agent_nonzero'};
 state.runs = [failed];
 try {
  await page.goto(`${service.origin}/#task=${task.id}&run=${failed.id}`);
  const card = page.getByRole('link', {name: `查看工作 ${task.goal}`, exact: true});
  await expect(card).toBeVisible();
  await page.getByRole('button', {name: /待我处理/}).click();
  const match=page.getByRole('dialog',{name:'查找工作'}).getByRole('row');
  await expect(match).toBeVisible();
  await expect(match).toContainText('执行失败');
  await expect(page.getByText('可以再做一版', {exact: true})).toBeVisible();
  state.runs = [runs[1], failed];
  await expect(match).toHaveCount(0);
  await expect(page.getByTestId('run-id')).toHaveText(failed.id);
  const interrupted = {...runs[1], execution_mode: 'real', state: 'interrupted', phase: 'agent', terminal_reason: 'resource_unknown'};
  state.runs = [interrupted, failed];
  await expect(match).toBeVisible();
  await expect(match).toContainText('已中断');
  await page.keyboard.press('Escape');
  await expect(page.getByText('可以再做一版', {exact: true})).toBeVisible();
  expect(state.writes).toBe(0);
 } finally {await page.close(); await service.stop();}
});

for (const timing of ['离开前收到', '切走后迟到']) test(`V1 journey: ${timing}的取消回执都不会带回重新打开的 Run`, async ({page}) => {
 const {service, state} = await fixture(page);
 const running = {...runs[0], execution_mode: 'real', state: 'running', phase: 'agent', terminal_reason: null};
 state.runs = [running, runs[1]];
 const ack = Promise.withResolvers();
 let attempts = 0;
 try {
  await page.route('**/runs/run-first/cancel', async route => {
   attempts++;
   if (timing === '切走后迟到') await ack.promise;
   await route.fulfill({json: running});
  });
  await page.goto(`${service.origin}/#task=${task.id}&run=${running.id}`);
  const cancel = page.getByRole('button', {name: '请求取消 Codex', exact: true});
  const feedback = page.getByTestId('cancel-status');
  await cancel.click();
  await expect.poll(() => attempts).toBe(1);
  await expect(feedback).toContainText(timing === '离开前收到' ? '停止未确认' : '取消请求中');
  const history = page.getByLabel('查看版本', {exact: true});
  await history.selectOption(runs[1].id);
  await expect(page.getByTestId('run-id')).toHaveText(runs[1].id);
  await history.selectOption(running.id);
  await expect(page.getByTestId('run-id')).toHaveText(running.id);
  if (timing === '切走后迟到') {
   const returned = page.waitForResponse(response => response.url().endsWith('/run-first/cancel'));
   ack.resolve();
   expect((await (await returned).json()).state).toBe('running');
  }
  await expect(cancel).toBeEnabled();
  await expect(feedback).toHaveCount(0);
  await expect(page.getByTestId('run-state')).toHaveText('Codex 执行中');
  expect(attempts).toBe(1);
  expect(state.writes).toBe(0);
 } finally {ack.resolve(); await page.close(); await service.stop();}
});

for (const action of ['保存', '放弃']) test(`W3 accessibility: ${action}后键盘焦点回到当前 Run 的编辑入口`, async ({page}) => {
 const {service, state} = await fixture(page);
 try {
  await page.goto(`${service.origin}/#task=${task.id}&run=run-first`);
  const edit = page.getByRole('button', {name: '编辑输入', exact: true});
  await tabTo(page, edit);
  await page.keyboard.press('Enter');
  const goal = page.getByLabel('目标', {exact: true});
  await expect(goal).toBeVisible();
  await expect.soft(goal, '打开编辑器后首个字段获得焦点').toBeFocused({timeout: 2500});
  await tabTo(page, goal);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText(`${action}前的本次编辑`);
  if (action === '保存') {
   await tabTo(page, page.getByRole('button', {name: '保存修改', exact: true}));
   await page.keyboard.press('Enter');
   await expect(page.getByText('修改已保存', {exact: true})).toBeVisible();
  } else {
   await page.keyboard.press('Shift+Tab');
   await expect(edit).toBeFocused();
   await page.keyboard.press('Enter');
   const dialog = page.getByRole('dialog', {name: '保留这次输入修改？'});
   await tabTo(page, dialog.getByRole('button', {name: '放弃修改', exact: true}));
   await page.keyboard.press('Enter');
   await expect(dialog).toBeHidden();
  }
  await expect.soft(edit).toHaveAttribute('aria-expanded', 'false', {timeout: 1500});
  await expect.soft(edit).toBeFocused({timeout: 1500});
  expect(await edit.evaluate(node => node.isConnected)).toBe(true);
  await expect(page.getByRole('heading', {name: action === '保存' ? '保存前的本次编辑' : task.goal, exact: true})).toBeVisible();
  await expect(page.getByTestId('run-id')).toHaveText('run-first');
  await expect(page.getByTestId('frozen-goal')).toHaveText('第一次冻结目标');
  expect(state.writes).toBe(action === '保存' ? 1 : 0);
 } finally {await page.close(); await service.stop();}
});

test('W3 navigation focus: 初次加载保留页面焦点，显式新建把焦点移到空白目标', async ({page}) => {
 const {service, state} = await fixture(page);
 try {
  await page.goto(service.origin + '/');
  const create = page.getByRole('link', {name: '新工作', exact: true});
  const goal = page.getByLabel('你想完成什么？', {exact: true});
  await expect(goal).toBeVisible();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await tabTo(page, create);
  await page.keyboard.press('Enter');
  await expect(goal).toBeFocused();
  await page.getByRole('link', {name: `查看工作 ${task.goal}`, exact: true}).click();
  await expect(page.getByTestId('run-id')).toHaveText('run-first');
  await create.click();
  await expect(goal).toHaveValue('');
  await expect(goal).toBeFocused();
  expect(state.writes).toBe(0);
 } finally {await page.close(); await service.stop();}
});

for (const decision of ['放弃修改', '保存并继续']) test(`W3 navigation focus: 保留草稿或${decision}后进入新建目标`, async ({page}) => {
 const {service, state} = await fixture(page);
 try {
  await page.goto(`${service.origin}/#task=${task.id}&run=run-first`);
  const edit = page.getByRole('button', {name: '编辑输入', exact: true});
  const create = page.getByRole('link', {name: '新工作', exact: true});
  const goal = page.getByLabel('目标', {exact: true});
  const dialog = page.getByRole('dialog', {name: '保留这次输入修改？'});
  await edit.click();
  await goal.fill('保留原任务草稿');
  await create.click();
  await dialog.getByRole('button', {name: '留在当前任务', exact: true}).click();
  await expect(goal).toHaveValue('保留原任务草稿');
  await expect.soft(goal).toBeFocused({timeout: 2000});
  await expect(page.getByTestId('run-id')).toHaveText('run-first');
  expect(state.writes).toBe(0);
  await create.click();
  await dialog.getByRole('button', {name: decision, exact: true}).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('run-id')).toHaveCount(0);
  const newGoal=page.getByLabel('你想完成什么？', {exact:true});
  await expect(newGoal).toHaveValue('');
  await expect(newGoal).toBeFocused();
  expect(await newGoal.evaluate(node => node.isConnected)).toBe(true);
  const taskLabel = decision === '放弃修改' ? task.goal : '保留原任务草稿';
  await expect(page.getByRole('link', {name: `查看工作 ${taskLabel}`, exact: true})).toBeVisible();
  expect(state.writes).toBe(decision === '放弃修改' ? 0 : 1);
 } finally {await page.close(); await service.stop();}
});

test('W3 navigation focus: 新工作草稿自动保存，后退可回原版，前进保留未提交内容', async ({page}) => {
 const {service, state} = await fixture(page);
 try {
  await page.goto(`${service.origin}/#task=${task.id}&run=run-second`);
  await expect(page.getByTestId('run-id')).toHaveText('run-second');
  await page.getByRole('link', {name: '新工作', exact: true}).click();
  const goal=page.getByLabel('你想完成什么？', {exact:true});
  await goal.fill('新建页上的草稿');
  await page.goBack();
  await expect(page.getByTestId('run-id')).toHaveText('run-second');
  await expect(page.getByRole('button',{name:'编辑输入',exact:true})).toBeFocused();
  await page.goForward();
  await expect(goal).toHaveValue('新建页上的草稿');
  await expect(goal).toBeFocused();
  expect(state.writes).toBe(0);
 } finally {await page.close(); await service.stop();}
});

test('W3 accessibility: 关闭交付预览与 Escape 都返回打开按钮', async ({page}) => {
 const {service, state} = await fixture(page);
 const sha = 'b'.repeat(64);
 const pkg = {id: 'package-preview', sha256: sha, type: 'change_package', run_id: 'run-first'};
 state.runs = [{...runs[0], execution_mode: 'real', state: 'completed', phase: 'complete'}];
 state.review = {package: pkg, artifacts: [{artifact: pkg, status: 'healthy'}], decision: {decision: 'accept', decided_at: '2026-12-12T08:00:00Z'},
  actions: ['download','cleanup'], blockers: [], diff: 'frozen reviewed changes', last_check: {drift: 'clear'}, delivery_integrity: {value: 'healthy'}};
 try {
  await page.goto(`${service.origin}/#task=${task.id}&run=run-first`);
  await expect(page.getByTestId('review-decision')).toHaveText('已接受交付物');
  const preview = page.getByRole('button', {name: '预览交付物', exact: true});
  const dialog = page.getByRole('dialog', {name: '交付物预览', exact: true});
  await expect(preview).toBeVisible();
  await tabTo(page, preview);
  for (const dismiss of ['关闭预览', 'Escape']) {
   await page.keyboard.press('Enter');
   await expect(dialog).toBeVisible();
   await expect(dialog).toContainText(pkg.id);
   await expect(dialog).toContainText(sha);
   expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true);
   if (dismiss === '关闭预览') {
    await tabTo(page, dialog.getByRole('button', {name: dismiss, exact: true}));
    await page.keyboard.press('Enter');
   } else await page.keyboard.press('Escape');
   await expect(dialog).toBeHidden();
   await expect(preview).toBeFocused();
   expect(await preview.evaluate(node => node.isConnected)).toBe(true);
  }
  expect(state.writes).toBe(0);
 } finally {await page.close(); await service.stop();}
});

test('W3 accessibility: 375px 和减少动效下可读取完整长路径、Diff 和错误', async ({page}, info) => {
 const {service, state} = await fixture(page);
 const path = `目录/${'unbroken-path-'.repeat(65)}.txt`;
 const diff = `diff --git a/sample b/sample\n+${'LongDiff'.repeat(350)}\n`;
 const error = 'RejectedSave'.repeat(85);
 const evidence = {...emptyEvidence, captures: [{point: 'after', version: {
  baseRevision: 'b'.repeat(40), headRevision: 'c'.repeat(40), resultTreeHash: 'd'.repeat(40), manifestSha256: 'e'.repeat(64),
  ignoredPolicy: 'fixture', entries: [{op: 'upsert', path}], diff,
 }}]};
 state.runs = [{...runs[0], execution_mode: 'real', state: 'failed', phase: 'test'}];
 state.writeError = error;
 try {
  await page.route('**/runs/run-first/evidence', route => route.fulfill({json: evidence}));
  await page.setViewportSize({width: 375, height: 812});
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.goto(`${service.origin}/#task=${task.id}&run=run-first`);
  const changes = page.getByRole('navigation', {name: '证据导航'}).getByRole('button', {name: '变更', exact: true});
  await tabTo(page, changes);
  await page.keyboard.press('Enter');
  await expect(changes).toBeFocused();
  const capture = page.getByRole('region', {name: '捕获变更'});
  await tabTo(page, capture.locator('summary').filter({hasText: '验证后捕获'}));
  await page.keyboard.press('Enter');
  await expect(capture.getByText(path, {exact: true})).toBeVisible();
  const rawToggle = capture.getByRole('button',{name:'查看原始记录'});
  await tabTo(page, rawToggle);
  await page.keyboard.press('Enter');
  const raw = capture.locator('pre').filter({hasText: 'LongDiff'});
  expect(await raw.textContent()).toBe(diff);
  await expect(raw).toBeVisible();
  expect(await raw.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  const edit = page.getByRole('button', {name: '编辑输入', exact: true});
  await tabTo(page, edit);
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByRole('button', {name: '保存修改', exact: true}));
  await page.keyboard.press('Enter');
  await expect(page.locator('form').getByRole('alert')).toHaveText(error);
  await expect(page.getByTestId('run-id')).toHaveText('run-first');
  for (const viewport of [{width: 375, height: 812}, {width: 1024, height: 768}, {width: 1440, height: 1000}]) {
   await page.setViewportSize(viewport);
   expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
   await page.screenshot({path: info.outputPath(`w3-evidence-${viewport.width}.png`), fullPage: true});
  }
  expect(await changes.evaluate(node => {
   const style = getComputedStyle(node);
   return [style.transitionDuration, style.animationDuration].every(value => value.split(',').every(duration => parseFloat(duration) === 0));
  }), '减少动效时，证据导航按钮没有过渡或动画').toBe(true);
  expect(state.writes).toBe(1);
 } finally {await page.close(); await service.stop();}
});

test('UI injection: keyboard reaches task, editor, history, review and download from initial focus',async({page})=>{
 const {service,state}=await fixture(page);
 state.runs=[runs[0],{...run('keyboard-review','键盘审核'),execution_mode:'real',state:'waiting_review',phase:'review'}];
 state.review={actions:['accept','reject'],package:{id:'keyboard-package',sha256:'a'.repeat(64)},decision:null,artifacts:[{artifact:{type:'change_package'},status:'healthy'}],blockers:[],diff:'keyboard fixture',last_check:{drift:'clear'},delivery_integrity:null};
 try{
  await page.goto(service.origin + '/');await expect(page.getByRole('link',{name:'查看工作 下一次目标',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.activeElement===document.body)).toBe(true);
  await tabTo(page,page.getByRole('link',{name:'查看工作 下一次目标',exact:true}));await page.keyboard.press('Enter');await expect(page.getByTestId('run-id')).toHaveText('run-first');
  await tabTo(page,page.getByText('编辑输入',{exact:true}));await page.keyboard.press('Space');
  await tabTo(page,page.getByLabel('目标',{exact:true}));await page.keyboard.press('ControlOrMeta+A');await page.keyboard.insertText('键盘编辑下一次目标');
  await tabTo(page,page.getByRole('button',{name:'保存修改',exact:true}));await page.keyboard.press('Enter');await expect(page.getByText('修改已保存',{exact:true})).toBeVisible();expect(state.writes).toBe(1);
  await tabTo(page,page.getByLabel('查看版本',{exact:true}));await page.keyboard.press('End');await page.keyboard.press('Enter');await expect(page.getByTestId('run-id')).toHaveText('keyboard-review');
  const accept=page.getByRole('button',{name:'接受交付物',exact:true});await expect(accept).toBeEnabled();await tabTo(page,accept);await page.keyboard.press('Space');await expect(page.getByTestId('review-decision')).toHaveText('已接受交付物');expect(state.writes).toBe(2);
  const download=page.getByRole('button',{name:'检查并下载交付物',exact:true});await expect(download).toBeEnabled();await tabTo(page,download);
  const downloaded=page.waitForEvent('download');await page.keyboard.press('Enter');await downloaded;await expect.poll(()=>state.writes).toBe(3);await expect.poll(()=>state.reads).toBeGreaterThanOrEqual(4);expect(state.writes).toBe(3);
 }finally{await page.close();await service.stop();}
});

test('UI injection: long frozen goal, DoD and request error fit a 375px viewport',async({page},info)=>{
 const {service,state}=await fixture(page),longGoal='LongGoal'.repeat(100),longDoD='LongAcceptance'.repeat(100),longError='LongReadFailure'.repeat(100);
 state.runs=[{...runs[0],input_snapshot:{...runs[0].input_snapshot,task:{...runs[0].input_snapshot.task,goal:longGoal,definition_of_done:[longDoD]}}}];
 try{
  await page.setViewportSize({width:375,height:812});await page.goto(`${service.origin}/#task=${task.id}&run=run-first`);
  await expect(page.getByTestId('frozen-goal')).toHaveText(longGoal);await expect(page.getByRole('region',{name:'本次冻结目标'})).toContainText(longDoD);
  await tabTo(page,page.getByText('编辑输入',{exact:true}));await page.keyboard.press('Enter');
  state.writeError=longError;await tabTo(page,page.getByRole('button',{name:'保存修改',exact:true}));await page.keyboard.press('Enter');await expect(page.locator('form').getByRole('alert')).toHaveText(longError);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:info.outputPath('narrow-long-input-error.png'),fullPage:true});expect(state.writes).toBe(1);
 }finally{await page.close();await service.stop();}
});

test('UI injection: review read failure closes stale actions and recovery clears the read error',async({page},info)=>{
 const {service,state}=await fixture(page);
 state.runs=[{...run('review-run','审核冻结目标'),execution_mode:'real',state:'waiting_review',phase:'review'}];
 state.review={actions:['accept','reject'],package:{id:'package-ui',sha256:'a'.repeat(64)},decision:null,artifacts:[{artifact:{type:'change_package'},status:'healthy'}],blockers:[],diff:'diff --git a/long b/long\n+'+'long'.repeat(500),last_check:{drift:'clear'},delivery_integrity:null};
 try{
  await page.goto(`${service.origin}/#task=${task.id}&run=review-run`);
  const accept=page.getByRole('button',{name:'接受交付物',exact:true});
  await expect(accept).toBeEnabled();
  await expect(page.getByTestId('package-integrity')).toContainText('当前封存证据完整');
  await expect(page.getByTestId('historical-resource')).toContainText('当时已确认安全');
  state.lock={run_id:'other-run',task_id:null,facts:{resource_state:'unknown'}};
  await expect(page.getByTestId('current-resource')).toContainText('当前全局持锁');await expect(accept).toBeDisabled();
  await expect(page.getByRole('region',{name:'交付物审核'})).toContainText('当前资源被锁定，暂停接受交付物');
  await expect(page.getByRole('button',{name:'拒绝本次结果',exact:true})).toBeEnabled();state.lock=null;
  await expect(accept).toBeEnabled();state.reviewOffline=true;
  await expect(page.getByTestId('review-read-status')).toContainText('无法确认');await expect(accept).toBeDisabled();
  await expect(page.getByTestId('package-integrity')).toContainText('无法确认');
  await page.getByRole('button',{name:'查看原始记录'}).click();
  await expect(page.getByTestId('review-diff')).toContainText('long');
  state.reviewOffline=false;await expect(accept).toBeEnabled();await expect(page.getByTestId('review-read-status')).toHaveCount(0);
  state.runs=[{...state.runs[0],state:'completed',phase:'complete'}];
  state.review={...state.review,actions:['download','cleanup'],decision:{decision:'accept',decided_at:'2026-10-19T00:00:00Z'},delivery_integrity:{value:'healthy'},blockers:['上次检查存在漂移或无法确认'],last_check:{drift:'unavailable',replay:null}};
  const download=page.getByRole('button',{name:'检查并下载交付物',exact:true});
  await expect(download).toBeEnabled();await expect(page.getByTestId('delivery-integrity')).toContainText('当前封存对象完整');
  await expect(page.getByTestId('review-next-step')).toContainText('检查并下载');
  state.offline=true;await expect(page.getByTestId('current-resource')).toContainText('无法确认');await expect(download).toBeDisabled();await expect(page.getByTestId('delivery-integrity')).toContainText('无法确认');state.offline=false;
  await expect(download).toBeEnabled();
  for(const [value,text] of [['missing','当前交付物缺失'],['corrupt','当前交付物损坏']]){
   state.review={...state.review,actions:[],delivery_integrity:{value}};
   await expect(page.getByTestId('delivery-integrity')).toContainText(text);await expect(download).toBeDisabled();await expect(page.getByTestId('review-decision')).toHaveText('已接受交付物');
   await expect(page.getByTestId('review-next-step')).toContainText('不可下载');
  }
  await page.screenshot({path:info.outputPath('accepted-corrupt.png'),fullPage:true});
  await page.setViewportSize({width:375,height:812});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if (await page.getByRole('button',{name:'查看原始记录'}).isVisible()) await page.getByRole('button',{name:'查看原始记录'}).click();
  expect(await page.getByTestId('review-diff').textContent()).toBe(state.review.diff);
  expect(await page.getByTestId('review-diff').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('narrow-corrupt.png'),fullPage:true});expect(state.writes).toBe(0);
  state.review={...state.review,actions:[],decision:{decision:'reject',decided_at:'2026-10-19T00:00:00Z'},delivery_integrity:null};
  await expect(page.getByTestId('review-next-step')).toContainText('调整任务');
  await expect(page.getByTestId('next-step')).toHaveCount(0);
  await expect(page.getByTestId('package-integrity')).toContainText('当前封存证据完整');
  await expect(page.getByText('本次已拒绝，未产生已接受交付物。',{exact:true})).toBeVisible();
  await expect(download).toHaveCount(0);
  state.review={...state.review,artifacts:[{artifact:{type:'change_package'},status:'missing'}]};
  await expect(page.getByTestId('package-integrity')).toContainText('成果包缺失');await expect(page.getByTestId('review-decision')).toHaveText('已拒绝本次结果');
 }finally{await page.close();await service.stop();}
});

for(const scenario of ['Start','Accept','Download','Cancel'])test(`UI injection: pending GET expires ${scenario} read state and then recovers`,async({page})=>{
 const {service,state}=await fixture(page);let release=()=>{};
 const labels={Start:'开始演示',Accept:'接受交付物',Download:'检查并下载交付物',Cancel:'请求取消 Codex'};
 if(scenario!=='Start'){
  state.runs=[{...run('pending-run','挂起读取'),execution_mode:'real',state:scenario==='Cancel'?'running':scenario==='Download'?'completed':'waiting_review',phase:scenario==='Cancel'?'agent':scenario==='Download'?'complete':'review'}];
  state.review={actions:scenario==='Download'?['download','cleanup']:['accept','reject'],package:{id:'pending-package',sha256:'a'.repeat(64)},decision:scenario==='Download'?{decision:'accept',decided_at:'2026-10-19T00:00:00Z'}:null,artifacts:[{artifact:{type:'change_package'},status:'healthy'}],blockers:[],diff:'fixture',last_check:{drift:'clear'},delivery_integrity:scenario==='Download'?{value:'healthy'}:null};
 }
 try{
  await page.goto(`${service.origin}/#task=${task.id}&run=${state.runs[0].id}`);
  const control=page.getByRole('button',{name:labels[scenario],exact:true});await expect(control).toBeEnabled();
  const holdKey=scenario==='Accept'?'reviewHold':'hold';state[holdKey]=new Promise(resolve=>release=resolve);
  const status=page.getByTestId(scenario==='Accept'?'review-read-status':'current-resource');
  await expect(status).toContainText('无法确认',{timeout:15000});
  if(scenario==='Cancel'){await expect(control).toBeEnabled();await tabTo(page,control);await page.keyboard.press('Space');await expect.poll(()=>state.writes).toBe(1);}
  else await expect(control).toBeDisabled();
  state[holdKey]=null;release();
  if(scenario==='Cancel')await expect(page.getByTestId('current-resource')).toContainText('当前未持锁');else await expect(control).toBeEnabled();
  await expect.poll(()=>state.reads).toBeGreaterThanOrEqual(4);expect(state.writes).toBe(scenario==='Cancel'?1:0);
 }finally{release();await page.close();await service.stop();}
});

test('UI injection: frozen input, hash selection and keyboard editing stay stable',async({page},info)=>{
 const {service,state}=await fixture(page);
 try{
  await page.goto(`${service.origin}/#task=${task.id}&run=run-first`);
  const frozen=page.getByRole('region',{name:'本次冻结目标'});
  await expect(frozen).toContainText('第一次冻结目标标准');
  await expect(page.getByTestId('frozen-goal')).toHaveCount(1);
  const summary=page.getByText('编辑输入',{exact:true});await summary.focus();await page.keyboard.press('Enter');
  await expect(page.getByLabel('目标',{exact:true})).toBeFocused();
  await page.getByLabel('目标',{exact:true}).fill('未保存的编辑');
  await expect.poll(()=>page.getByLabel('目标',{exact:true}).inputValue()).toBe('未保存的编辑');
  await expect.poll(()=>state.reads).toBeGreaterThanOrEqual(4);await expect(page.getByLabel('目标',{exact:true})).toBeFocused();
  await expect(frozen).not.toContainText('未保存的编辑');
  const save=page.getByRole('button',{name:'保存修改',exact:true});await page.keyboard.press('Tab');
  await expect(page.getByRole('button',{name:'更换工作目录'})).toBeFocused();
  await page.keyboard.press('Tab');await expect(save).toBeFocused();await page.keyboard.press('Enter');
  await expect(page.getByText('修改已保存',{exact:true})).toBeVisible();expect(state.writes).toBe(1);
  await page.evaluate(()=>{location.hash='task=task-ui&run=run-second';});
  await expect(frozen).toContainText('第二次冻结目标标准');
  await page.reload();await expect(page.getByTestId('run-id')).toHaveText('run-second');
  await page.evaluate(()=>{location.hash='task=task-ui&run=does-not-exist';});
  await expect(page.getByText('找不到这一版，请在工作记录中重新选择。',{exact:true})).toBeVisible();
  await page.setViewportSize({width:375,height:812});
  await page.evaluate(()=>{location.hash='task=task-ui&run=run-first';});await expect(frozen).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('narrow-history.png'),fullPage:true});
 }finally{await page.close();await service.stop();}
});

test('UI injection: delayed old facts never replace the selected historical record',async({page})=>{
 const {service,state}=await fixture(page);let release;state.delayedFacts=new Promise(resolve=>release=resolve);state.runs=runs.map(item=>({...item,execution_mode:'real'}));
 try{
  await page.goto(`${service.origin}/#task=${task.id}&run=run-first`);
  await expect(page.getByTestId('historical-resource')).toContainText('正在读取');
  await expect(page.getByText('未形成可读取变更证据。',{exact:false})).toHaveCount(0);
  state.facts=null;await page.evaluate(()=>{location.hash='task=task-ui&run=run-second';});
  await expect(page.getByTestId('historical-resource')).toContainText('未记录资源事实');release();state.delayedFacts=null;
  await expect.poll(()=>state.reads).toBeGreaterThanOrEqual(4);
  await expect(page.getByTestId('historical-resource')).toContainText('未记录资源事实');await expect(page.getByTestId('frozen-goal')).toHaveText('第二次冻结目标');
 }finally{release();await page.close();await service.stop();}
});

test('UI injection: unknown reads keep explicit keyboard Cancel available without an automatic retry',async({page})=>{
 const {service,state}=await fixture(page);state.runs=[{...run('running-run','可请求取消'),execution_mode:'real',state:'running',phase:'agent'}];
 try{
  await page.goto(`${service.origin}/#task=${task.id}&run=running-run`);
  const cancel=page.getByRole('button',{name:'请求取消 Codex',exact:true});await expect(cancel).toBeEnabled();state.offline=true;
  await expect(page.getByTestId('current-resource')).toContainText('无法确认');await expect(cancel).toBeEnabled();
  await page.getByText('编辑输入',{exact:true}).focus();
  for(let index=0;index<30&&!await cancel.evaluate(node=>node===document.activeElement);index++)await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();await page.keyboard.press('Space');await expect.poll(()=>state.writes).toBe(1);
  state.offline=false;await expect.poll(()=>state.reads).toBeGreaterThanOrEqual(4);expect(state.writes).toBe(1);
 }finally{await page.close();await service.stop();}
});

test('UI injection: initial facts or evidence failure reports uncertainty instead of loading',async({page})=>{
 const {service,state}=await fixture(page);state.runs=[{...runs[0],execution_mode:'real',state:'interrupted',phase:'agent',terminal_reason:'service_restart_no_resume'}];state.facts=null;
 state.lock={run_id:'run-first',task_id:null,facts:{resource_state:'unknown',resource_lock:'held'}};
 try{
  for(const failure of ['facts','evidence']){
   state.detailFailure=failure;
   if(failure==='facts')await page.goto(`${service.origin}/#task=${task.id}&run=run-first`);else await page.reload();
   await expect(page.getByTestId('run-id')).toHaveText('run-first');
   await expect(page.getByTestId('historical-resource')).toContainText('无法确认');
   await expect(page.getByTestId('historical-resource')).not.toContainText('正在读取');
   await expect(page.getByRole('alert').filter({hasText:'UI 首次执行证据读取失败'})).toBeVisible();
   await expect(page.getByTestId('current-resource')).toContainText('当前全局持锁');
   const snapshot=await page.getByTestId('snapshot').textContent();
   state.detailFailure='';
   await expect(page.getByTestId('historical-resource')).toContainText('未记录资源事实');
   await expect(page.getByRole('alert').filter({hasText:'UI 首次执行证据读取失败'})).toHaveCount(0);
   await expect(page.getByTestId('snapshot')).toHaveText(snapshot);
   await expect(page.getByTestId('run-state')).toHaveText('停止状态未知 · 资源保持锁定');
   await expect(page.getByTestId('current-resource')).toContainText('当前全局持锁');
   await expect(page.getByRole('button',{name:'开始演示',exact:true})).toBeDisabled();expect(state.writes).toBe(0);
  }
 }finally{await page.close();await service.stop();}
});


test('UI injection: confirmed timeout explains agent and capture failure without claiming verification ran',async({page})=>{
 const {service,state}=await fixture(page);
 state.runs=[{...runs[0],execution_mode:'real',state:'failed',phase:'agent',terminal_reason:'agent_not_successful'}];
 state.facts={resource_state:'safe',trigger:'timeout',stdout_drained:true,stderr_drained:true};
 try{
  await page.goto(`${service.origin}/#task=${task.id}&run=run-first`);
  await expect(page.getByTestId('execution-timeout')).toHaveText('Agent 执行超时，未进入后续验证或审核。');
  state.runs=[{...state.runs[0],phase:'test',terminal_reason:'initial_capture_error'}];
  await expect(page.getByTestId('execution-timeout')).toHaveText('验证前版本捕获超时，未启动验证命令。');
  state.detailFailure='facts';
  await expect(page.getByTestId('historical-resource')).toContainText('无法确认');
  await expect(page.getByTestId('execution-timeout')).toHaveCount(0);
  state.detailFailure='';state.facts={resource_state:'safe',trigger:'natural'};
  await expect(page.getByTestId('historical-resource')).toContainText('当时已确认安全');
  await expect(page.getByTestId('execution-timeout')).toHaveCount(0);
  expect(state.writes).toBe(0);
 }finally{await page.close();await service.stop();}
});
