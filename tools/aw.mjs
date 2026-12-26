import { lstatSync, readFileSync } from 'node:fs';
import { parseHandoffQuery, resolveHandoff } from '../apps/server/dist/work-handoff.js';

function readPack(path) {
  if (!path?.endsWith('.aw.json') || !lstatSync(path).isFile()) throw new Error('invalid_pack');
  return JSON.parse(readFileSync(path, 'utf8'));
}

function main(args) {
  const sources = [],
    queryArgs = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--pack') sources.push(args[++i]);
    else queryArgs.push(args[i]);
  }
  const query = parseHandoffQuery(queryArgs);
  if (!query) return { status: 'invalid_query' };
  try {
    return resolveHandoff(sources.map(readPack), query);
  } catch {
    return { status: 'invalid_pack' };
  }
}

const reply = main(process.argv.slice(2));
console.log(JSON.stringify(reply, null, 2));
if (reply.status !== 'ok') process.exitCode = 2;
