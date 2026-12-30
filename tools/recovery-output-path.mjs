import { resolve } from 'node:path';
import { ROOT } from './generate-registries.mjs';

export const DEFAULT_RECOVERY_OUTPUT = 'evidence/final-audit/FINAL-AUD-20261229-01/15-recovery-drill';

/**
 * Resolve the isolated recovery-drill output without ever treating argv[0]
 * (the Node executable) as an output path when --out is omitted.
 */
export function resolveRecoveryOutput(argv = process.argv, root = ROOT) {
  const at = argv.indexOf('--out');
  if (at < 0) return resolve(root, DEFAULT_RECOVERY_OUTPUT);
  const value = argv[at + 1];
  if (!value || value.startsWith('--')) throw new Error('--out requires a non-option path');
  return resolve(root, value);
}
