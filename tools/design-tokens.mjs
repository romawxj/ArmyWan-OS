#!/usr/bin/env node
// DESIGN.md -> portal/tokens.css generator / drift check.
import { parseArgs } from 'node:util';
import { DESIGN_FILE, TOKENS_CSS_FILE, checkTokens, writeTokens, summarizeDesign, parseDesignFile } from '../packages/design/tokens.mjs';

let values;
try {
  ({ values } = parseArgs({
    options: {
      write: { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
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
  process.stdout.write([
    'Usage: node tools/design-tokens.mjs --write | --check [--json] [--file DESIGN.md] [--out portal/tokens.css]',
    '  --write   regenerate portal/tokens.css from DESIGN.md front matter',
    '  --check   verify portal/tokens.css matches DESIGN.md (exit 1 on drift)',
    '  --json    machine-readable summary on stdout',
    '',
  ].join('\n'));
  process.exit(0);
}

const designFile = values.file ?? DESIGN_FILE;
const cssFile = values.out ?? TOKENS_CSS_FILE;

try {
  if (values.write) {
    const model = parseDesignFile(designFile);
    const result = writeTokens({ designFile, cssFile });
    const summary = { ...summarizeDesign(model), action: 'write', ok: true };
    process.stdout.write(values.json ? `${JSON.stringify(summary, null, 2)}\n` : `${summary.summary}\nwrote ${cssFile} (${result.css.length} bytes)\n`);
    process.exit(0);
  }
  if (values.check) {
    const result = checkTokens({ designFile, cssFile });
    const summary = { ...summarizeDesign(result.model), action: 'check', ok: result.ok, drift: result.drift };
    if (values.json) process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    else process.stdout.write(result.ok ? `tokens up to date: ${cssFile}\n${summary.summary}\n` : `TOKEN DRIFT: ${cssFile} does not match DESIGN.md. Run: node tools/design-tokens.mjs --write\n`);
    process.exit(result.ok ? 0 : 1);
  }
  // no flags: summary only (read-only)
  const model = parseDesignFile(designFile);
  const summary = summarizeDesign(model);
  process.stdout.write(values.json ? `${JSON.stringify(summary, null, 2)}\n` : `${summary.summary}\n`);
} catch (error) {
  process.stderr.write(`design-tokens: ${error.message}\n`);
  process.exit(1);
}
