import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { mkdtempSync,mkdirSync,writeFileSync,readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { startTestService } from '../../tools/test-service.mjs';

test('explicit verification shows real streams, captured versions and read-only restart history',async({browser},info)=>{
 test.skip(!process.env.WORKOS_G1_EVIDENCE||process.platform!=='win32','Requires actual matching Windows G1 manifest');test.setTimeout(300000);
 const directory=mkdtempSync(join(tmpdir(),'workos-ui-verification-'));const source=join(directory,'source');mkdirSync(source);const git=args=>execFileSync('git',['-C',source,...args],{encoding:'utf8',windowsHide:true}).trim();
 git(['init']);writeFileSync(join(source,'README.md'),'disposable browser verification fixture\n');git(['add','.']);git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','base']);
 let service,context;const errors=[];
 try {
  service=await startTestService(join(directory,'data'), 0, undefined, [], source);context=await browser.newContext({viewport:{width:1440,height:1100}});context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));let page=await context.newPage();await page.goto(service.origin + '/');

  // Historical engineering runs still have immutable command evidence. Seed via the API.
  const session=await(await context.request.get(service.origin+'/api/session')).json();
  async function post(path,data){
    const response=await context.request.post(service.origin+path,{headers:{Origin:service.origin,'X-WorkOS-Session':session.session_token},data});
    expect(response.status()).toBe(201);return response.json();
  }
  const task=await post('/api/tasks',{goal:'Create verified-browser.txt containing exactly browser-verified followed by a newline. Do not commit or run tests.',definition_of_done:['fixture'],repository_path:source,verification_draft:{command:`node -e "require('node:assert/strict').equal(require('node:fs').readFileSync('verified-browser.txt','utf8'),'browser-verified\\n');console.log('验证标准输出');console.error('验证标准错误')"`,timeout_seconds:60}});
  const {run:started}=await post('/api/tasks/'+task.id+'/runs',{execution_mode:'real',request_id:randomUUID(),verify:true,expected_task_revision:1});
  const id=started.id,historicalURL=service.origin+'/#task='+task.id+'&run='+id;
  await page.close();await expect.poll(async()=>(await(await context.request.get(`${service.origin}/api/runs/${id}`)).json()).state,{timeout:240000}).toBe('succeeded');
  const run=await(await context.request.get(`${service.origin}/api/runs/${id}`)).json();const proof=await(await context.request.get(`${service.origin}/api/runs/${id}/evidence`)).json();expect(run.input_snapshot.verification_selection).toEqual({verify:true,expected_task_revision:1});expect(proof.stages.map(x=>x.stage)).toEqual(['agent','capture-before','verification','capture-after']);expect(proof.verification.version_match).toBe('match');expect(readFileSync(join(run.input_snapshot.execution.workspace_path,'verified-browser.txt'),'utf8')).toBe('browser-verified\n');
  page=await context.newPage();await page.goto(historicalURL);await expect(page.getByTestId('run-state')).toHaveText('验证命令通过 · 捕获版本一致');await expect(page.getByRole('navigation',{name:'工作记录'})).not.toContainText('未检查');await expect(page.getByTestId('verification-result')).toContainText('验证前后捕获版本一致');
  for(const name of ['验证前文件改动','验证后文件改动','验证 stdout','验证 stderr'])await page.locator('summary').filter({hasText:name}).click();
  const proofPanel=page.getByRole('region',{name:'验证证据'});await expect(proofPanel).toContainText('verified-browser.txt');await expect(proofPanel).toContainText('验证标准输出');await expect(proofPanel).toContainText('验证标准错误');await expect(proofPanel).toContainText('未重新检查当前副本');await expect(page.getByText('可以再做一版',{exact:true})).toBeVisible();await page.screenshot({path:info.outputPath('verification-result.png'),fullPage:true});
  const port=Number(new URL(service.origin).port);await service.stop();writeFileSync(join(run.input_snapshot.execution.workspace_path,'post-capture.txt'),'later');service=await startTestService(join(directory,'data'), port, undefined, [], source);await page.goto(historicalURL);await page.reload();await expect(page.getByTestId('verification-result')).toContainText('验证前后捕获版本一致');expect(await(await context.request.get(`${service.origin}/api/runs/${id}/evidence`)).json()).toEqual(proof);
  const caps=await(await context.request.get(service.origin+'/api/capabilities')).json();expect(caps.accept).toBe(false);expect(caps.accepted_delivery).toBe(false);expect(git(['status','--porcelain','--untracked-files=all'])).toBe('');expect(errors).toEqual([]);await info.attach('fixture-location',{body:JSON.stringify({directory}),contentType:'application/json'});
 }finally{await context?.close();await service?.stop();}
});
