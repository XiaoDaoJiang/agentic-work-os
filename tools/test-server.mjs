// Explicit file enumeration works identically in PowerShell/cmd and POSIX shells.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const directory = new URL('../apps/server/test/', import.meta.url);
const workOnly = process.argv.includes('--work');
const tests = readdirSync(directory)
  .filter((name) => name.endsWith('.test.mjs') && (!workOnly || name.startsWith('work-')))
  .sort()
  .map((name) => fileURLToPath(new URL(name, directory)));
if (!tests.length) throw new Error('No server tests discovered');
const result = spawnSync(process.execPath, ['--test', ...tests], { stdio: 'inherit' });
if (result.error) console.error(result.error);
process.exitCode = result.status ?? 1;
