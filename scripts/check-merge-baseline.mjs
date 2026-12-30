#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { evaluateMergeBaseline } from '../packages/recovery/merge-baseline.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const value = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const result = evaluateMergeBaseline({ root, main: value('--main', 'main'), head: value('--head', 'HEAD') });
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exitCode = 2;
