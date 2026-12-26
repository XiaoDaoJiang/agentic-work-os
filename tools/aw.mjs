import { lstatSync, readFileSync } from 'node:fs';
import { parseHandoffQuery, resolveHandoff } from '../apps/server/dist/work-handoff.js';

function readPack(path) {
  if (!path?.endsWith('.aw.json') || !lstatSync(path).isFile()) throw new Error('invalid_pack');
  return JSON.parse(readFileSync(path, 'utf8'));
}

function readLink(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 2048) throw new Error('invalid_link');
  const { v, port, runId, access } = JSON.parse(readFileSync(path, 'utf8'));
  if (
    v !== 1 ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    typeof runId !== 'string' ||
    typeof access !== 'string' ||
    !/^[0-9a-f-]{36}$/.test(access)
  )
    throw new Error('invalid_link');
  return { port, runId, access };
}

async function linked(paths, args, directory) {
  const grants = paths.map(readLink);
  const port = grants[0].port;
  if (grants.some((g) => g.port !== port)) return { status: 'invalid_link' };
  const target = new URL('http://127.0.0.1:' + port + '/api/agent-handoff');
  if (directory) target.searchParams.set('directory', directory);
  for (const part of args) target.searchParams.append('arg', part);
  const response = await fetch(target, {
    headers: { 'x-workos-link': JSON.stringify(grants.map(({ runId, access }) => ({ runId, access }))) },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  return response.ok ? response.json() : { status: 'unavailable' };
}

async function main(args) {
  const sources = [],
    queryArgs = [];
  const links = [];
  let directory;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--pack') sources.push(args[++i]);
    else if (args[i] === '--link') links.push(args[++i]);
    else if (args[i] === '--directory' && directory === undefined) directory = args[++i] ?? '';
    else queryArgs.push(args[i]);
  }
  const query = parseHandoffQuery(queryArgs);
  if (!query || (directory !== undefined && (!directory.trim() || query.op !== 'current' || sources.length)))
    return { status: 'invalid_query' };
  if (!sources.length && !links.length && process.env.AW_LINK) links.push(process.env.AW_LINK);
  if (links.length) {
    if (sources.length || links.some((path) => !path)) return { status: 'invalid_query' };
    try {
      return await linked(links, queryArgs, directory);
    } catch {
      return { status: 'unavailable' };
    }
  }
  try {
    return resolveHandoff(sources.map(readPack), query);
  } catch {
    return { status: 'invalid_pack' };
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(`只读工作交接 · 不会创建、修改或验收工作
  node tools/aw.mjs current --link 工作.awlink
  node tools/aw.mjs current --directory 设计稿 --link A.awlink --link B.awlink
  node tools/aw.mjs show 工作编号 --pack 工作.aw.json
  node tools/aw.mjs read 成果编号 --link 工作.awlink
  node tools/aw.mjs trace 工作编号 --attempt 尝试编号 --after 0 --pack 工作.aw.json

先在工作页打开“交接与轨迹”。--link 是本机限时授权，可撤回。
--pack 是不可撤回的离线副本。请勿混用两种来源。
目录只在已授权的工作里筛选。匹配多个版本时，先选择工作或使用单个来源。
没有传入文件时，可从 AW_LINK 指定的本机关联文件读取。默认输出 JSON。`);
} else {
  const reply = await main(args);
  console.log(JSON.stringify(reply, null, 2));
  if (reply.status !== 'ok') process.exitCode = 2;
}
