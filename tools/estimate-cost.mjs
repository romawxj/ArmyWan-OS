#!/usr/bin/env node
// RQ-306: tools/estimate-cost.mjs — pre-render budget estimate, freeze/approve/resume and
// estimate-vs-actual ledger. See packages/budget/cli.mjs for the command reference.
import { runCli } from '../packages/budget/cli.mjs';

process.exitCode = runCli(process.argv.slice(2));
