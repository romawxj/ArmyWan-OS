// JSON-schema loading and validation for the director pipeline.
// Schemas live in schemas/v3/director-*.schema.json (the legacy schemas/*.schema.json
// count is asserted by tools/verify.mjs, so v3 schemas stay in their own folder).

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { SCHEMA_FILES, SCHEMA_IDS } from './constants.mjs';
import { DirectorError, ERROR_CODES } from './errors.mjs';

export const DIRECTOR_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SCHEMA_DIR = resolve(DIRECTOR_ROOT, 'schemas', 'v3');

let ajv = null;
const rawSchemas = new Map();
const validators = new Map();

function ensureAjv() {
  if (ajv) return ajv;
  ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
  for (const [kind, file] of Object.entries(SCHEMA_FILES)) {
    const path = resolve(SCHEMA_DIR, file);
    const schema = JSON.parse(readFileSync(path, 'utf8'));
    if (schema.$id !== SCHEMA_IDS[kind]) {
      throw new Error(`schema $id mismatch for ${file}: ${schema.$id}`);
    }
    rawSchemas.set(kind, schema);
    ajv.addSchema(schema, SCHEMA_IDS[kind]);
  }
  return ajv;
}

/** Return a deep copy of a director schema by kind (e.g. 'script', 'checkpoint'). */
export function getSchema(kind) {
  ensureAjv();
  const schema = rawSchemas.get(kind);
  if (!schema) {
    throw new DirectorError(ERROR_CODES.SCHEMA_VALIDATION_FAILED, `unknown schema kind "${kind}"`);
  }
  return structuredClone(schema);
}

function validatorFor(kind) {
  ensureAjv();
  if (validators.has(kind)) return validators.get(kind);
  if (!SCHEMA_IDS[kind]) {
    throw new DirectorError(ERROR_CODES.SCHEMA_VALIDATION_FAILED, `unknown schema kind "${kind}"`);
  }
  const validate = ajv.getSchema(SCHEMA_IDS[kind]);
  if (!validate) {
    throw new DirectorError(ERROR_CODES.SCHEMA_VALIDATION_FAILED, `schema not registered: ${kind}`);
  }
  validators.set(kind, validate);
  return validate;
}

function formatAjvErrors(errors) {
  return (errors || []).slice(0, 12).map((error) => ({
    instancePath: error.instancePath || '/',
    keyword: error.keyword,
    message: error.message,
    params: error.params,
  }));
}

/**
 * Validate a value against a director schema. Never throws on invalid data;
 * use assertValid when you want a typed DirectorError.
 * @returns {{valid: boolean, errors: Array<{instancePath: string, keyword: string, message: string}>}}
 */
export function validate(kind, value) {
  const validateFn = validatorFor(kind);
  const ok = validateFn(value);
  return { valid: Boolean(ok), errors: ok ? [] : formatAjvErrors(validateFn.errors) };
}

/**
 * Throw SCHEMA_VALIDATION_FAILED (or a caller-chosen code) when the value does
 * not satisfy the named director schema.
 */
export function assertValid(kind, value, options = {}) {
  const result = validate(kind, value);
  if (!result.valid) {
    const code = options.code || ERROR_CODES.SCHEMA_VALIDATION_FAILED;
    throw new DirectorError(code, options.message || `${kind} artifact failed ${kind} schema validation`, {
      kind,
      errors: result.errors,
    });
  }
  return value;
}

/** List the director schema kinds currently registered. */
export function schemaKinds() {
  ensureAjv();
  return [...rawSchemas.keys()];
}
