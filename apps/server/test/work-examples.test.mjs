import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { demoResult, demoSteps, examples } from '../dist/work-examples.js';

function example(category) {
  const item = examples.find((item) => item.category === category);
  assert.ok(item, category);
  return item;
}

function result(category, ...revisions) {
  const item = example(category);
  return demoResult(item.instruction, revisions, item.id);
}

function decode(output) {
  const bytes = Buffer.from(output.base64, 'base64');
  assert.equal(bytes.toString('base64'), output.base64);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

test('eight examples deliver distinct readable results using UTF-8 attachments', () => {
  assert.deepEqual(
    examples.map((item) => item.category),
    ['写作', '旅行', '艺术', '编程', '研究', '日常', '创意', '综合'],
  );
  assert.equal(new Set(examples.map((item) => item.id)).size, 8);
  assert.equal(new Set(examples.map((item) => item.instruction)).size, 8);
  const summaries = new Set();
  let withFiles = 0;
  for (const item of examples) {
    const actual = demoResult(item.instruction, [], item.id);
    assert.match(actual.summary, /演示/);
    assert.match(actual.summary, /[\u4e00-\u9fff]/);
    assert.equal(demoSteps(item.id).length, 3);
    assert.ok(demoSteps(item.id).some((step) => step.includes('演示')));
    assert.deepEqual(demoResult(item.instruction, [], item.id), actual);
    assert.equal(new Set(actual.outputs.map((output) => output.name)).size, actual.outputs.length);
    summaries.add(actual.summary);
    if (actual.outputs.length) withFiles++;
    for (const output of actual.outputs) {
      assert.match(output.name, /^[a-z][a-z0-9-]*\.(md|svg|mjs)$/);
      assert.ok(decode(output).trim());
    }
  }
  assert.equal(summaries.size, 8);
  assert.ok(withFiles > 0 && withFiles < examples.length);
  assert.match(result('旅行').summary, /虚构/);
  assert.match(result('研究').summary, /模拟/);
});

test('the writing demo can get shorter, lead with key points, or use a table', () => {
  const original = result('写作');
  const short = result('写作', '请精简一点。');
  assert.ok(short.summary.length < original.summary.length);
  const points = result('写作', '请把重点放在最前面。');
  assert.match(points.summary, /^演示[^\n]*\n\n- /);
  assert.notEqual(points.summary, short.summary);
  const table = result('写作', '提炼要点', '改成表格');
  assert.match(table.summary, /\| 要点 \| 内容 \|/);
  assert.match(decode(table.outputs[0]), /\| 要点 \| 内容 \|/);
  assert.equal(table.outputs[0].mimeType, 'text/plain');
  assert.deepEqual(result('写作'), original);
});

test('a supported revision survives a subsequent out-of-scope request', () => {
  const shortened = result('写作', '缩短一点');
  const unsupported = '用该机构负责人的签名署名。';
  const review = result('写作', '缩短一点', unsupported);
  assert.match(review.summary, /演示暂不支持/);
  assert.ok(!review.summary.includes(unsupported));
  assert.deepEqual(review.outputs, shortened.outputs);
});

test('custom input and an edited example receive an editable card with explicit limits', () => {
  const item = example('写作');
  const original = '整理雾谷二号仓的虚构清单';
  const current = demoResult(original, [], item.id);
  assert.deepEqual(current, demoResult(original, []));
  assert.match(current.summary, /自定义|自填/);
  assert.match(current.summary, /未调用模型/);
  assert.match(current.summary, /从你的输入摘录/);
  assert.notEqual(current.summary, result('写作').summary);
  assert.match(decode(current.outputs[0]), /待填写/);
  const revised = demoResult(original, ['输出表格'], item.id);
  assert.match(revised.summary, /\| 要点 \| 内容 \|/);
  assert.match(decode(revised.outputs[0]), /待填写/);
  assert.match(decode(revised.outputs[0]), /从你的输入摘录/);
  assert.ok(decode(revised.outputs[0]).includes(original));
});

test('poster download is standalone SVG and can switch palette independently of format', () => {
  const findPoster = (result) => result.outputs.find((output) => output.mimeType === 'image/svg+xml');
  const poster = findPoster(result('艺术'));
  const warm = findPoster(result('艺术', '改成暖色', '提炼要点'));
  assert.ok(poster && warm);
  assert.equal(poster.name, warm.name);
  const svg = decode(poster);
  assert.match(svg, /^<svg [^>]*viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /<\/svg>\s*$/);
  assert.match(svg, /换书/);
  assert.doesNotMatch(
    svg.replace('http://www.w3.org/2000/svg', ''),
    /<script|<foreignObject|\son\w+=|(?:href|src)=|https?:/i,
  );
  assert.notEqual(decode(warm), svg);
});

test('downloaded code runs with Node and outputs a correct synthetic total', (t) => {
  const file = result('编程').outputs.find((output) => output.name.endsWith('.mjs'));
  assert.ok(file);
  const directory = mkdtempSync(join(tmpdir(), 'work-demo-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, file.name);
  writeFileSync(path, decode(file), 'utf8');
  const processResult = spawnSync(process.execPath, [path], { encoding: 'utf8', timeout: 5000 });
  assert.equal(processResult.error, undefined);
  assert.equal(processResult.status, 0, processResult.stderr);
  assert.match(processResult.stdout, /苹果：3/);
  assert.match(processResult.stdout, /梨：2/);
  assert.match(processResult.stdout, /总计：5/);
});

test('a supported edit appended to the example produces the same draft as an explicit refinement', () => {
  const writing = example('写作');
  assert.deepEqual(
    demoResult(writing.instruction + ' 精简一点。', [], writing.id),
    result('写作', '精简一点'),
  );
  assert.deepEqual(
    demoResult(writing.instruction + ' 精简一点。', ['改成表格'], writing.id),
    result('写作', '精简一点', '改成表格'),
  );
  const art = example('艺术');
  assert.deepEqual(demoResult(art.instruction + '改成暖色', [], art.id), result('艺术', '改成暖色'));
  assert.match(demoResult(writing.instruction + '精简一点并替我发送', [], writing.id).summary, /行动卡/);
});
