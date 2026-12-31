import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { appendFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
const send = (value, callback) => process.stdout.write(JSON.stringify(value) + '\n', callback);
const record = value => appendFileSync('rpc.jsonl', JSON.stringify(value) + '\n');
record({ argv: process.argv.slice(2), pid: process.pid });
let model;
let contract = false;
let worker;
let workerClosed;
let replies = 0;
async function closeAfterEof() {
  if (contract) {
    renameSync('rpc.jsonl', '../rpc.jsonl');
    if (model === 'close-error') process.exitCode = 7;
    return;
  }
  if (model === 'eof-worker') {
    worker.send('stop');
    const exitCode = await workerClosed;
    if (exitCode !== 0) throw new Error('owned worker failed to exit cleanly');
    writeFileSync('worker-closed.txt', 'worker-exited-after-eof');
  }
  if (model === 'eof-output') {
    const stdout = JSON.stringify({ method: 'fixture/eof-output', params: { data: 'o'.repeat(256 * 1024) } }) + '\n';
    const stderr = 'e'.repeat(256 * 1024) + '\n';
    await Promise.all([
      new Promise((resolve, reject) => process.stdout.write(stdout, error => error ? reject(error) : resolve())),
      new Promise((resolve, reject) => process.stderr.write(stderr, error => error ? reject(error) : resolve())),
    ]);
    writeFileSync('flushed.json', JSON.stringify({ stdout: Buffer.byteLength(stdout), stderr: Buffer.byteLength(stderr) }));
  }
  writeFileSync('closed.txt', 'stdin-drained');
}
const turn = status => ({ id: 'turn-fixture', status, items: [], error: null });
const command = status => ({ id: 'command', type: 'commandExecution', command: 'fixture-only', cwd: process.cwd(), processId: null, status, commandActions: [], aggregatedOutput: '', exitCode: null, durationMs: null });
const finish = () => {
  if (model === 'file') writeFileSync('trip.txt', 'day one');
  if (model === 'empty') return send({ method:'turn/completed', params:{ threadId:'thread-fixture', turn:turn('completed') } });
  if (model === 'children') {
    const child = (sender, id, status, message = null, turnId = 'turn-fixture') => send({
      method:'item/completed', params:{ threadId:sender, turnId, item:{
        type:'collabAgentToolCall', id:'call-' + id, tool:'spawnAgent', status:'completed',
        senderThreadId:sender, receiverThreadIds:[id], prompt:'不可展示的委派内容',
        agentsStates:{ [id]:{ status, message } },
      } },
    });
    child('thread-fixture', 'wrong', 'completed', '错误归属', 'other-turn');
    child('thread-fixture', 'one', 'running');
    child('thread-fixture', 'one', 'running');
    child('thread-fixture', 'two', 'completed', '已核对');
    child('one', 'three', 'completed');
    child('three', 'four', 'running');
    child('four', 'five', 'running');
    child('unknown', 'orphan', 'completed', '不可归属');
    send({ method:'item/completed', params:{ threadId:'thread-fixture', turnId:'turn-fixture', item:{ type:'agentMessage', phase:'final_answer', id:'final', text:'hello' } } });
    send({method:'turn/completed', params:{threadId:'thread-fixture', turn:turn('completed')}});
    const late = {method:'item/completed',params:{threadId:'four',turnId:'turn-fixture',item:{
      type:'collabAgentToolCall', id:'wait', tool:'wait', status:'completed', senderThreadId:'four',
      receiverThreadIds:['five'], prompt:null, agentsStates:{five:{status:'completed',message:'迟到的核对结果'}},
    }}};
    send(late);
    return send(late);
  }
  if (model === 'fragments') {
    for (const [phase, text] of [['commentary','整理行程'], ['partial_answer','第一段'], ['final_answer','第二段']])
      send({ method:'item/completed', params:{ threadId:'thread-fixture', turnId:'turn-fixture', item:{ type:'agentMessage', phase, id:phase, text } } });
    return send({ method:'turn/completed', params:{ threadId:'thread-fixture', turn:turn('completed') } });
  }
  if (model === 'late-crash') {
    send({ method: 'item/agentMessage/delta', params: { threadId: 'thread-fixture', turnId: 'turn-fixture', itemId: 'message', delta: 'x'.repeat(512 * 1024) } });
    return send({ method: 'turn/completed', params: { threadId: 'thread-fixture', turn: turn('completed') } }, () => {
      setTimeout(() => {
        writeFileSync('exiting.json', JSON.stringify({ pid: process.pid, code: 7 }));
        process.exit(7);
      }, 30);
    });
  }
  if (model === 'malformed') process.stdout.write('not-json\n');
  if (model === 'invalid-notification') send({ method: 'item/completed', params: { broken: true } });
  if (model === 'approval') send({ method: 'item/completed', params: { threadId: 'thread-fixture', turnId: 'turn-fixture', item: command('declined') } });
  if (model === 'questions') send({ method: 'item/completed', params: { threadId: 'thread-fixture', turnId: 'turn-fixture', item: {type:'fileChange',id:'same-item',changes:[],status:'declined'} } });
  if (model === 'work-result') {
    send({ method:'item/completed', params:{ threadId:'thread-fixture', turnId:'turn-fixture', item:{ type:'agentMessage', phase:'commentary', id:'note', text:'还在准备' } } });
    send({ method:'item/completed', params:{ threadId:'thread-fixture', turnId:'turn-fixture', item:{ type:'agentMessage', phase:'final_answer', id:'final', text:'给你的最终回答。' } } });
    return send({ method:'turn/completed', params:{ threadId:'thread-fixture', turn:turn('completed') } });
  }
  send({ method: 'item/agentMessage/delta', params: { threadId: 'thread-fixture', turnId: 'turn-fixture', itemId: 'message', delta: 'hello' } });
  send({ method: 'item/completed', params: { threadId: 'thread-fixture', turnId: 'turn-fixture', item: { id: 'message', type: 'agentMessage', text: 'hello' } } });
  send({ method: 'turn/completed', params: { threadId: 'thread-fixture', turn: turn(model === 'failed' ? 'failed' : 'completed') } });
};
readline.createInterface({ input: process.stdin }).on('close', () => { closeAfterEof().catch(error => { console.error(error); process.exitCode = 1; }); }).on('line', line => {
  const message = JSON.parse(line); record(message);
  if (message.method === 'initialize') send({ id: message.id, result: { userAgent: 'codex/0.165.0' } });
  if (message.method === 'mcpServerStatus/list') send({ id: message.id, result: { data: [{ runtimeStatus: model === 'active-mcp' && message.params.cursor ? 'ready' : 'disabled', tools: {} }], nextCursor: message.params.cursor ? null : 'next' } });
  if (message.method === 'config/read') send({ id: message.id, result: { config: existsSync('invalid-config') ? null : { approval_policy: 'never', sandbox_mode: 'workspace-write', model_provider: 'openai', windows: { sandbox: 'elevated' }, features: { apps: false, hooks: false, plugins: false, unified_exec: false }, notify: [], mcp_servers: { 'personal.server': { command: 'must-not-start' }, disabled: { enabled: false } } } } });
  if (message.method === 'thread/start') {
    model = message.params.model;
    contract = model.startsWith('contract-');
    if (contract) model = model.slice('contract-'.length);
    if (model === 'close-timeout') setInterval(() => {}, 1000);
    if (model === 'eof-worker') {
      worker = spawn(process.execPath, ['-e', "const fs=require('node:fs'); const timer=setInterval(()=>{},1000); process.on('message',message=>{if(message==='stop'){clearInterval(timer);fs.writeFileSync('worker-stopped.txt','stop-requested-after-eof');process.disconnect();}});"], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
      workerClosed = new Promise((resolve, reject) => { worker.once('error', reject); worker.once('close', resolve); });
      writeFileSync('worker.json', JSON.stringify({ pid: worker.pid }));
    }
    send({ id: message.id, result: { thread: { id: 'thread-fixture' }, approvalPolicy: model === 'unsafe-policy' ? 'on-request' : 'never', modelProvider: 'openai', cwd: process.cwd(), sandbox: { type: 'workspaceWrite', networkAccess: false, writableRoots: [] } } });
  }
  if (message.method === 'turn/start') {
    if (model === 'rpc-error') return send({ id: message.id, error: { code: -32602, message: 'fixture rejected turn' } });
    send({ id: message.id, result: { turn: turn('inProgress') } });
    send({ method: 'turn/started', params: { threadId: 'thread-fixture', turn: turn('inProgress') } });
    if (model === 'crash') return process.exit(7);
    if (['questions','secret','wrong-thread','wrong-turn'].includes(model)) {
      const params = { threadId: 'thread-fixture', turnId: 'turn-fixture', itemId: 'same-item' };
      if (model === 'wrong-thread') params.threadId='other-thread';
      if (model === 'wrong-turn') params.turnId='ended-turn';
      send({id:'site',method:'item/tool/requestUserInput',params:{...params,isBlocking:true,questions:[
        {id:'where',header:'地点',question:'雨天去哪里？',isSecret:false,isOther:false,options:[{label:'室内',description:'有顶棚'},{label:'改期',description:'下周举行'}]},
        {id:'when',header:'时间',question:model === 'secret'?'不可显示的合成问题':'几点开始？',isSecret:model === 'secret',isOther:true,options:null}
      ]}});
      if (model === 'secret') return;
      send({id:2,method:'item/tool/requestUserInput',params:{...params,isBlocking:false,questions:[{id:'short',header:'字数',question:'最多多少字？',isSecret:false,isOther:true,options:null}]}});
      send({method:'item/started',params:{...params,item:{type:'fileChange',id:'same-item',changes:[],status:'inProgress'}}});
      send({id:'approve',method:'item/fileChange/requestApproval',params:{...params,grantRoot:'unrelated-path'}});
      return;
    }
    if (model === 'approval') {
      send({ method: 'item/started', params: { threadId: 'thread-fixture', turnId: 'turn-fixture', item: command('inProgress') } });
      send({ id: 'approval', method: 'item/commandExecution/requestApproval', params: { threadId: 'thread-fixture', turnId: 'turn-fixture', itemId: 'command', approvalId: null } });
    }
    else setTimeout(finish, 30);
  }
  if (message.id === 'approval' && message.result) { writeFileSync('approval.json', JSON.stringify(message.result)); finish(); }
  if (['questions','wrong-thread','wrong-turn'].includes(model) && ['site',2,'approve'].includes(message.id) && message.result) {
    const requestId=message.id;
    send({method:'serverRequest/resolved',params:{threadId:'wrong-thread',requestId}});
    setTimeout(()=>{
      send({method:'serverRequest/resolved',params:{threadId:'thread-fixture',requestId}});
      if (++replies===3) finish();
    },200);
  }
});
