import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { codexInvocation } from '../dist/codex-adapter.js';
import { ensureWorkRepository, assertBaseline } from '../dist/real-executor.js';
import { workAnswer, workFiles, workProgress, workPrompt } from '../dist/work-output.js';

const output = (text, stream = 'stdout') => ({ stage: 'agent', stream, text });
const plain = { goal: '制作一张海报', work: { mode: 'codex', instruction: '制作一张海报' } };

test('a long revision reaches the provider intact without a long command line, replaced input is rejected', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'work-handoff-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = mkdtempSync(join(root, 'workspace-'));
  const prompt = '请继续修改：\n' + '一份很长的资料'.repeat(6000) + '\n最后一行';
  const executable = fileURLToPath(new URL('./fixtures/codex-app-server.mjs', import.meta.url));
  const invocation = codexInvocation(cwd, prompt, 'success', executable, 'file');
  assert.ok(invocation.argv.join('').length < 2000);
  const run = () =>
    spawnSync(invocation.program, invocation.argv, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    });
  writeFileSync(join(root, 'instruction.txt'), prompt);
  assert.equal(run().status, 0);
  const rpc = () => readFileSync(join(cwd, 'rpc.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rpc().find((item) => item.method === 'turn/start').params.input[0].text, 'User: ' + prompt);
  writeFileSync(join(root, 'instruction.txt'), '不应发给模型');
  assert.equal(run().status, 1);
  assert.equal(rpc().filter((item) => item.method === 'turn/start').length, 1);
});

test('ordinary work can start without a user project and never silently adopts existing files', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'work-space-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = ensureWorkRepository(dir);
  assert.deepEqual(readdirSync(repo), ['.git']);
  const { head } = assertBaseline(repo);
  assert.equal(assertBaseline(ensureWorkRepository(dir)).head, head);
  writeFileSync(join(repo, 'foreign.txt'), 'untouched');
  assert.throws(() => ensureWorkRepository(dir));
  assert.ok(readdirSync(repo).includes('foreign.txt'));
});

test('the saved response survives split frames and excludes command output and diagnostics', () => {
  const logs = [
    output('{"type":"text-delta","text":"草稿"}\n{"type":"tool-result","text":"工具输出"}\n{"typ'),
    output('{"type":"answer","text":"错误输出"}\n', 'stderr'),
    output('e":"answer","text":"第一行\\n第二行"}\n'),
  ];
  assert.equal(workAnswer(logs), '第一行\n第二行');
  assert.equal(workAnswer([output('{"type":"text-delta","text":"还在写"}\n')]), '');
  assert.equal(workAnswer([output('{"type":"answer","text":"截断')]), '');
});

test('a correction includes the original request and the preceding result, not an internal id', () => {
  const prompt = workPrompt(
    { ...plain, work: { ...plain.work, instruction: '改用暖色', parentRunId: 'run_previous' } },
    '蓝绿色海报',
  );
  for (const content of ['制作一张海报', '改用暖色', '蓝绿色海报']) assert.ok(prompt.includes(content));
  assert.ok(!prompt.includes('run_previous'));
  assert.ok(workPrompt(plain).includes(plain.goal));
});

test('deliverable files keep exact bytes and useful names including non-ASCII', () => {
  const base64 = Buffer.from('<svg></svg>').toString('base64');
  assert.deepEqual(
    workFiles([
      { op: 'delete', path: 'old.txt' },
      { op: 'upsert', path: '图片/晨光.svg', content_base64: base64 },
      { op: 'upsert', path: 'note.md', content_base64: 'YQ==' },
    ]),
    [
      { name: '图片/晨光.svg', mimeType: 'image/svg+xml', base64 },
      { name: 'note.md', mimeType: 'text/markdown', base64: 'YQ==' },
    ],
  );
});

test('progress only names the driver that the host identifies', () => {
  const run = { state: 'running', phase: 'agent' };
  const answer = [output('{"type":"answer","text":"完成"}\n')];
  assert.deepEqual(workProgress(run, answer, 'Codex').slice(1), [
    { label: '已收到 Codex 的最终回答', status: 'complete' },
    { label: 'Codex 正在处理', status: 'active' },
  ]);
  assert.deepEqual(workProgress(run, answer).slice(1), [
    { label: '已收到最终回答', status: 'complete' },
    { label: '正在处理', status: 'active' },
  ]);
});

test('only observable progress is shown, failures stop before any review step', () => {
  const events = [
    output('{"type":"reasoning-delta","text":"private-data"}\n{"type":"activity","text":"在整理路线"}\n'),
  ];
  const labels = workProgress({ state: 'failed', phase: 'agent' }, events);
  assert.ok(labels.some((item) => item.label.includes('在整理路线')));
  assert.equal(labels.at(-1).status, 'error');
  assert.doesNotMatch(JSON.stringify(labels), /private-data|验收|已完成/);
  const answer = output('{"type":"answer","text":"只应出现在正文"}\n');
  const finished = workProgress({ state: 'waiting_review', phase: 'review' }, [
    answer,
    { ...output(''), stage: 'verification' },
  ]);
  assert.match(JSON.stringify(finished), /收到.*回答/);
  assert.doesNotMatch(JSON.stringify(finished), /只应出现在正文/);
});

for (const [model, text] of [
  ['children', 'hello'],
  ['success', 'hello'],
  ['work-result', '给你的最终回答。'],
]) {
  test('Codex delivers one final response, without progress notes: ' + model, (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'work-answer-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const executable = fileURLToPath(new URL('./fixtures/codex-app-server.mjs', import.meta.url));
    const invocation = codexInvocation(cwd, 'literal fixture prompt', model, executable);
    const result = spawnSync(invocation.program, invocation.argv, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    });
    assert.equal(result.status, 0);
    if (model === 'children') {
      const rpc = readFileSync(join(cwd, 'rpc.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      assert.equal(rpc.filter(row => row.method === 'turn/start').length, 1);
      assert.doesNotMatch(result.stdout, /错误归属|不可归属|不可展示的委派内容/);
      const steps = workProgress({state:'completed'}, [output(result.stdout)], 'Codex');
      assert.deepEqual(steps[0].assistants, [
        { id:'one', parent:null, status:'处理中' },
        { id:'two', parent:null, status:'已完成', result:'已核对' },
        { id:'three', parent:'one', status:'已完成' },
        { id:'four', parent:'three', status:'处理中' },
        { id:'five', parent:'four', status:'已完成', result:'迟到的核对结果' },
      ]);
    }
    const events = result.stdout.trim().split('\n').map(JSON.parse);
    assert.deepEqual(
      events.filter((row) => row.type === 'answer').map((row) => row.text),
      [text],
    );
  });
}
