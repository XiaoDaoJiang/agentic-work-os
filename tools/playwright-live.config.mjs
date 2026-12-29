import { fileURLToPath } from 'node:url';
import base from '../playwright.config.mjs';
import { liveCases } from './test-levels.mjs';

const key = process.env.WORKOS_E2E_CASE;
if (!Object.hasOwn(liveCases, key)) throw new Error('请从 test-levels 选择一个真实场景。');
const { file, grep } = liveCases[key];

export default {
  ...base,
  testDir: fileURLToPath(new URL('../tests/e2e/', import.meta.url)),
  testIgnore: [],
  testMatch: '**/' + file,
  grep: new RegExp(grep),
};
