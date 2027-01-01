// RQ-307 — Ajv validators for the compliance rule library and preflight report.
// Schemas live under schemas/v3/ (registry-locked schemas/*.schema.json is untouched).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const SCHEMA_DIR = fileURLToPath(new URL('../../schemas/v3/', import.meta.url));

export const RULES_SCHEMA_ID = 'https://armywan.local/schemas/v3/compliance-rules.schema.json';
export const REPORT_SCHEMA_ID = 'https://armywan.local/schemas/v3/compliance-report.schema.json';
export const RULES_SCHEMA_FILE = 'compliance-rules.schema.json';
export const REPORT_SCHEMA_FILE = 'compliance-report.schema.json';

let cachedAjv = null;

function getAjv() {
  if (cachedAjv) return cachedAjv;
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
  for (const file of [RULES_SCHEMA_FILE, REPORT_SCHEMA_FILE]) {
    const schema = JSON.parse(readFileSync(join(SCHEMA_DIR, file), 'utf8'));
    ajv.addSchema(schema);
  }
  cachedAjv = ajv;
  return ajv;
}

function formatErrors(validate) {
  return (validate.errors ?? []).map((e) => ({
    path: e.instancePath || '/',
    message: `${e.message ?? 'invalid'}${e.params?.additionalProperty ? ` (${e.params.additionalProperty})` : ''}`,
  }));
}

/** Validate the policy object against schemas/v3/compliance-rules.schema.json. */
export function validateRulesPolicySchema(policy) {
  const validate = getAjv().getSchema(RULES_SCHEMA_ID);
  if (!validate) throw new Error('compliance rules schema is not registered');
  const valid = Boolean(validate(policy));
  return { valid, errors: valid ? [] : formatErrors(validate) };
}

/** Validate a preflight report against schemas/v3/compliance-report.schema.json. */
export function validateReportSchema(report) {
  const validate = getAjv().getSchema(REPORT_SCHEMA_ID);
  if (!validate) throw new Error('compliance report schema is not registered');
  const valid = Boolean(validate(report));
  return { valid, errors: valid ? [] : formatErrors(validate) };
}

/** Exposed for tests that want to assert the schema files parse and expose ids. */
export function loadComplianceSchemas() {
  return {
    rules: JSON.parse(readFileSync(join(SCHEMA_DIR, RULES_SCHEMA_FILE), 'utf8')),
    report: JSON.parse(readFileSync(join(SCHEMA_DIR, REPORT_SCHEMA_FILE), 'utf8')),
  };
}
