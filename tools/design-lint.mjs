#!/usr/bin/env node
// Official-semantics design.md linter (11 rules ported from google-labs-code/design.md).
import { parseArgs } from 'node:util';
import { lintDesignFile, formatFindings, UPSTREAM } from '../packages/design/lint.mjs';
import { DESIGN_FILE } from '../packages/design/tokens.mjs';

let values;
try {
  ({ values } = parseArgs({
    options: {
      json: { type: 'boolean', default: false },
      file: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  }));
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
if (values.help) {
  process.stdout.write('Usage: node tools/design-lint.mjs [--file DESIGN.md] [--json] [--out file.json]\n');
  process.exit(0);
}
try {
  const result = lintDesignFile(values.file ?? DESIGN_FILE);
  if (values.out) {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { dirname } = await import('node:path');
    mkdirSync(dirname(values.out), { recursive: true });
    writeFileSync(values.out, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  }
  if (values.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    process.stdout.write(`${formatFindings(result)}\n`);
    process.stdout.write(`rules: ${result.rulesImplemented}/11 · upstream ${UPSTREAM.commit.slice(0, 12)}\n`);
  }
  process.exit(result.ok ? 0 : 1);
} catch (error) {
  process.stderr.write(`design-lint: ${error.message}\n`);
  process.exit(1);
}
