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

const reply = await main(process.argv.slice(2));
console.log(JSON.stringify(reply, null, 2));
if (reply.status !== 'ok') process.exitCode = 2;
