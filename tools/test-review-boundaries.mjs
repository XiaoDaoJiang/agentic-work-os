import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,renameSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setupVerificationFixture,waitForFixture} from './verify-verification.mjs';

const helper=resolve('experiments/milestone-0/native-runner/target/debug/diagnostic-runner.exe');
const request=(context,decision='accept')=>({request_id:randomUUID(),decision,package_id:context.package.id,package_sha256:context.package.sha256,note:'boundary regression'});
const counts=(store,id)=>Object.fromEntries(['artifacts','run_logs','stage_output','stage_observations','captured_versions','verification_results','execution_facts'].map(table=>[table,store.db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE run_id=?`).get(id).n]));

test('cleanup keeps a pending or changed workspace and preserves an accepted delivery',async()=>{
 const root=mkdtempSync(join(tmpdir(),'workos-cleanup-')),f=await setupVerificationFixture(root,helper,"[Console]::WriteLine('verified')",{review:true,managedWorkspace:true});
 try{
  f.executor.launch(f.run);
  await waitForFixture(()=>f.store.getRun(f.run.id).state==='waiting_review',f.pipelineBudget,'cleanup fixture review');
  await assert.rejects(f.executor.delivery(f.run.id,true),/已接受/);
  assert.ok(existsSync(f.workspace));
  await f.executor.review(f.run.id,request(await f.executor.reviewContext(f.run.id)));
  const decision=f.store.getReviewDecision(f.run.id), before=counts(f.store,f.run.id);
  const file=join(f.workspace,'README.md'), original=readFileSync(file);
  writeFileSync(file,'unsealed edit');
  await assert.rejects(f.executor.delivery(f.run.id,true),/检查未通过/);
  assert.ok(existsSync(f.workspace));
  writeFileSync(file,original);
  const lateFile=join(f.workspace,'late-save.txt');
  const checkPackage=f.executor.checkPackage.bind(f.executor);
  f.executor.checkPackage=async (...args)=>{
   const result=await checkPackage(...args);
   writeFileSync(lateFile,'saved after the first drift check');
   f.executor.checkPackage=checkPackage;
   return result;
  };
  await assert.rejects(f.executor.delivery(f.run.id,true),{code:'CHECK_FAILED'});
  assert.equal(readFileSync(lateFile,'utf8'),'saved after the first drift check');
  const recovery=join(dirname(f.workspace),'workspace.recovery');
  assert.equal(existsSync(recovery),false);
  renameSync(lateFile,join(root,'late-save.txt'));
  f.executor.checkPackage=async (...args)=>{
   const result=await checkPackage(...args);
   if(args[3]) writeFileSync(join(args[3],'open-handle-save.txt'),'saved after the second drift check');
   return result;
  };
  const cleaned=await f.executor.delivery(f.run.id,true);
  f.executor.checkPackage=checkPackage;
  assert.equal(existsSync(f.workspace),false);
  assert.deepEqual(readFileSync(join(recovery,'README.md')),original);
  assert.equal(readFileSync(join(recovery,'open-handle-save.txt'),'utf8'),'saved after the second drift check');
  assert.deepEqual(f.store.getReviewDecision(f.run.id),decision);
  assert.deepEqual(counts(f.store,f.run.id),before);
  assert.deepEqual((await f.executor.delivery(f.run.id)).bytes,cleaned.bytes);
  await f.executor.delivery(f.run.id,true);
 }finally{await f.executor.close();f.store.close();}
});

test('waiting review checks every prerequisite, current drift, concurrent decision and mid-check qualification',async()=>{
 const root=mkdtempSync(join(tmpdir(),'workos-review-boundaries-')),f=await setupVerificationFixture(root,helper,"[Console]::WriteLine('verified')",{review:true});
 try{
  f.executor.launch(f.run);await waitForFixture(()=>f.store.getRun(f.run.id).state!=='running',f.pipelineBudget,'review boundary pipeline');assert.equal(f.store.getRun(f.run.id).state,'waiting_review');
  const context=await f.executor.reviewContext(f.run.id),saved=counts(f.store,f.run.id);let checks=0;
  assert.deepEqual(context.actions,['accept','reject']);
  const check=f.executor.checkPackage.bind(f.executor);f.executor.checkPackage=(...args)=>{checks++;return check(...args);};
  for(const {artifact} of context.artifacts){
   const file=join(root,'runs','artifacts',artifact.content_location),bytes=readFileSync(file),backup=file+'.fixture-backup';
   renameSync(file,backup);
   const missing=await f.executor.reviewContext(f.run.id);
   assert.deepEqual(missing.actions,artifact.type==='change_package'?[]:['reject']);
   await assert.rejects(f.executor.review(f.run.id,request(context)),/缺失|损坏/);
   renameSync(backup,file);
   writeFileSync(file,'corrupt prerequisite');await assert.rejects(f.executor.review(f.run.id,request(context)),/缺失|损坏/);writeFileSync(file,bytes);
   assert.equal(f.store.getReviewDecision(f.run.id),null);
  }
  assert.equal(checks,0,'missing or corrupt bytes must reject before spawning checks');
  for(const directory of [f.workspace,join(root,'source')]){
   const file=join(directory,'README.md'),bytes=readFileSync(file);writeFileSync(file,'outside edit');
   await assert.rejects(f.executor.review(f.run.id,request(context)),/检查未通过/);assert.equal(f.store.lastResourceCheck(f.run.id).drift,'detected');assert.equal(f.store.resourceLock(),null);assert.equal(f.store.getReviewDecision(f.run.id),null);writeFileSync(file,bytes);
  }
  const gate=f.executor.reviewGate;f.executor.checkPackage=async(...args)=>{const result=await check(...args);f.executor.reviewGate=()=>null;return result;};
  await assert.rejects(f.executor.review(f.run.id,request(context)),/G2/);assert.equal(f.store.lastResourceCheck(f.run.id).drift,'clear');assert.equal(f.store.getReviewDecision(f.run.id),null);assert.equal(f.store.getTask(f.run.task_id).state,'review');f.executor.reviewGate=gate;
  let started,release;const entered=new Promise(resolveStarted=>started=resolveStarted),barrier=new Promise(resolveRelease=>release=resolveRelease);
  f.executor.checkPackage=async(...args)=>{started();await barrier;return check(...args);};
  const accepting=f.executor.review(f.run.id,request(context));await entered;
  try{await assert.rejects(async()=>f.executor.review(f.run.id,request(context,'reject')),/当前检查或执行/);}finally{release();}
  await accepting;assert.equal(f.store.getReviewDecision(f.run.id).decision,'accept');assert.equal(f.store.getTask(f.run.task_id).state,'done');assert.equal(f.store.db.prepare("SELECT COUNT(*) n FROM events WHERE run_id=? AND type='run.terminal'").get(f.run.id).n,1);assert.deepEqual(counts(f.store,f.run.id),saved);
 }finally{await f.executor.close();f.store.close();}
});

test('Cancel after the first Artifact insert stops sealing before a Package or review can be published',async()=>{
 const root=mkdtempSync(join(tmpdir(),'workos-seal-cancel-')),f=await setupVerificationFixture(root,helper,"[Console]::WriteLine('verified')",{review:true});
 try{
  const prepare=f.store.db.prepare.bind(f.store.db);let cancelled=false;
  f.store.db.prepare=sql=>{const statement=prepare(sql);if(/^insert into artifacts\(/i.test(sql)){const insert=statement.run.bind(statement);statement.run=(...args)=>{const result=insert(...args);if(!cancelled){cancelled=true;f.executor.cancel(f.run.id);}return result;};}return statement;};
  f.executor.launch(f.run);await waitForFixture(()=>f.store.getRun(f.run.id).state!=='running',f.pipelineBudget,'seal cancellation pipeline');
  assert.equal(cancelled,true);assert.equal(f.store.getRun(f.run.id).state,'cancelled');assert.deepEqual(f.store.artifacts(f.run.id).map(row=>row.type),['agent_log']);assert.equal(f.store.getReviewDecision(f.run.id),null);assert.equal(f.store.lastResourceCheck(f.run.id),null);assert.equal(f.store.resourceLock(),null);assert.equal(f.store.getTask(f.run.task_id).state,'ready');
 }finally{await f.executor.close();f.store.close();}
});
