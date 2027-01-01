// Small hashing helpers shared by checkpoints, handlers and QA.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonicalJson } from '../domain/index.mjs';

/** sha256 of UTF-8 text/bytes exactly as stored (no canonicalisation). */
export function sha256Bytes(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** sha256 of the canonical JSON (sorted keys) of a value. */
export function sha256Canonical(value) {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/** sha256 of a file's raw bytes (Buffer). */
export function sha256File(path) {
  return sha256Bytes(readFileSync(path));
}

/** Serialise JSON deterministically for hashing (not for reading). */
export function canonicalText(value) {
  return canonicalJson(value);
}

/** Pretty JSON with a trailing newline, as written to run directories. */
export function prettyJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}
