import { readFileSync } from 'node:fs';
import { evaluatePractices } from '../apps/server/dist/work-evaluation.js';

const [path, minutes] = process.argv.slice(2);
try {
  if (!path || !/\.jsonl?$/i.test(path) || (minutes !== undefined && !minutes.trim()))
    throw new Error('INVALID_INPUT');
  const body = readFileSync(path, 'utf8')
    .replace(/^\uFEFF/, '')
    .trim();
  const rows = /\.jsonl$/i.test(path)
    ? body
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line))
    : JSON.parse(body);
  const result = evaluatePractices(rows, minutes === undefined ? undefined : Number(minutes));
  console.log(JSON.stringify(result, null, 2));
  if (result.stop) process.exitCode = 3;
} catch (err) {
  const error = ['UNPAIRED', 'DUPLICATE', 'MISMATCH'].includes(err.message) ? err.message : 'INVALID_INPUT';
  console.log(JSON.stringify({ error }));
  process.exitCode = 2;
}
