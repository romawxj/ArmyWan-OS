#!/usr/bin/env node
// Offline validator for ArmyWan v5 provider-onboarding requests (task-19 / RQ-323).
//
// Usage:
//   node tools/validate-routing-provider.mjs <request.yaml|request.json> [...]
//   node tools/validate-routing-provider.mjs <file> --root <repo-or-fixture-root> --json
//
// Exit codes: 0 valid, 1 validation errors, 2 usage / I/O error.
//
// This tool never calls a provider and never opens a console. "Real trial"
// evidence means: structured metadata says real_provider_call:true with a
// provider task id, and the cited file exists under evidence/, is non-empty and
// does not declare itself synthetic/mock. That is a gate against accidental or
// fake promotion, not proof that a human has audited the trial. Founders still
// verify evidence and billing in the console.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, '..');
export const SCHEMA_PATH = path.join(REPO_ROOT, 'schemas', 'v5', 'provider-onboarding.template.json');
export const DEFAULT_ROOT = REPO_ROOT;

const AjvCtor = Ajv2020.default ?? Ajv2020;
let compiledValidator = null;

function getAjvValidator() {
  if (compiledValidator) return compiledValidator;
  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  const ajv = new AjvCtor({ allErrors: true, strict: false });
  compiledValidator = ajv.compile(schema);
  return compiledValidator;
}

/** Environment-variable / DSH credential reference name only. */
const ENV_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;

const FORBIDDEN_KEYS = new Set([
  'apikey',
  'apikeyvalue',
  'secret',
  'secretkey',
  'accesskey',
  'accesskeyid',
  'accesstoken',
  'authtoken',
  'bearer',
  'password',
  'passwd',
  'credential',
  'credentialvalue',
  'clientsecret',
  'token',
]);

// Patterns look for literal credentials, not reference names. Error messages
// deliberately do NOT repeat the matched text.
export const SECRET_PATTERNS = [
  {
    id: 'sk-family-key',
    re: /\bsk-(?:sp-|ws-|ant-|live-|test-)?[A-Za-z0-9_-]{8,}\b/,
  },
  {
    id: 'aws-access-key-id',
    re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  },
  {
    id: 'github-token',
    re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  },
  {
    id: 'slack-token',
    re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  },
  {
    id: 'google-api-key',
    re: /\bAIza[0-9A-Za-z_-]{20,}\b/,
  },
  {
    id: 'pem-private-key',
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  },
  {
    id: 'bearer-literal',
    re: /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/,
  },
  {
    id: 'generic-credential-assignment',
    re: /\b(?:api[_-]?key|secret|password|passwd|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*(?!null\b|~|""|''|#)([^\s#]{6,})/i,
  },
];

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isMapping(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function formatAjvError(error) {
  const where = error.instancePath || '/';
  let message = `${where}: ${error.message}`;
  if (error.params && error.params.additionalProperty) {
    message += ` (additional property "${error.params.additionalProperty}")`;
  }
  if (error.params && error.params.missingProperty) {
    message += ` (missing "${error.params.missingProperty}")`;
  }
  if (error.params && Array.isArray(error.params.allowedValues)) {
    message += ` (allowed: ${error.params.allowedValues.join(', ')})`;
  }
  return message;
}

/**
 * Scan raw text for literal secrets before YAML parsing. Returns messages that
 * never contain the matched value.
 */
export function scanSecrets(text) {
  const hits = [];
  for (const { id, re } of SECRET_PATTERNS) {
    const match = re.exec(text);
    if (!match) continue;
    const line = text.slice(0, match.index).split(/\r?\n/).length;
    hits.push(
      `SECRET_PATTERN:${id} (line ${line}): a literal credential-like value was found. ` +
        'Only an api_key_env reference name is allowed; remove the value from this file. ' +
        'The value is not repeated in this message.',
    );
  }
  return hits;
}

/**
 * Reject fields whose name is a raw secret rather than an env reference.
 */
export function findForbiddenKeyErrors(value, basePath = '', errors = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findForbiddenKeyErrors(item, `${basePath}[${index}]`, errors));
    return errors;
  }
  if (!isMapping(value)) return errors;
  for (const [key, child] of Object.entries(value)) {
    const where = basePath ? `${basePath}.${key}` : key;
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (FORBIDDEN_KEYS.has(normalized)) {
      errors.push(
        `${where}: plaintext secret field is not allowed; use an api_key_env reference name and keep the value in the DSH local credential store.`,
      );
    }
    findForbiddenKeyErrors(child, where, errors);
  }
  return errors;
}

/**
 * Validate an evidence path. It must be repo/fixture-relative under evidence/,
 * exist, be a non-empty file, and not be a fixture/synthetic/placeholder.
 */
export function validateEvidencePath(rawPath, rootDir, where, errors) {
  if (!nonEmptyString(rawPath)) {
    errors.push(`${where}: evidence path must be a non-empty string`);
    return false;
  }
  if (rawPath.includes('\\')) {
    errors.push(`${where}: use forward slashes in repo-relative evidence paths`);
    return false;
  }
  const segments = rawPath.split('/');
  if (path.isAbsolute(rawPath) || segments.includes('..') || segments.includes('.')) {
    errors.push(`${where}: evidence path must be a clean repo-relative path under evidence/`);
    return false;
  }
  if (!rawPath.startsWith('evidence/')) {
    errors.push(`${where}: evidence path must start with evidence/`);
    return false;
  }
  if (segments.some((segment) => /^(fixtures?|mocks?|examples?|synthetic|templates?)$/i.test(segment))) {
    errors.push(`${where}: fixtures/mocks/examples/synthetic/templates are not real trial evidence`);
    return false;
  }
  const absPath = path.resolve(rootDir, rawPath);
  const relative = path.relative(rootDir, absPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    errors.push(`${where}: evidence path escapes the repository/root`);
    return false;
  }
  let stat;
  try {
    stat = fs.statSync(absPath);
  } catch {
    errors.push(`${where}: cited evidence file does not exist: ${rawPath}`);
    return false;
  }
  if (!stat.isFile()) {
    errors.push(`${where}: cited evidence path is not a regular file: ${rawPath}`);
    return false;
  }
  if (stat.size === 0) {
    errors.push(`${where}: cited evidence file is empty: ${rawPath}`);
    return false;
  }
  let content = '';
  if (stat.size <= 2 * 1024 * 1024) {
    try {
      content = fs.readFileSync(absPath, 'utf8');
    } catch {
      errors.push(`${where}: cited evidence file is unreadable: ${rawPath}`);
      return false;
    }
    if (/"synthetic"\s*:\s*true\b/i.test(content) || /\b(?:TRIAL_EVIDENCE_SYNTHETIC|SYNTHETIC_ONLY|MOCK_ONLY)\b/.test(content)) {
      errors.push(`${where}: cited evidence file declares itself synthetic/mock and cannot support STAGING_VERIFIED: ${rawPath}`);
      return false;
    }
  }
  return true;
}

function validatePriceRef(rawPath, rootDir, where, errors) {
  if (rawPath === null || rawPath === undefined) return;
  if (typeof rawPath !== 'string') return; // schema reports the type error
  if (rawPath.startsWith('https://')) {
    try {
      const url = new URL(rawPath);
      if (url.protocol !== 'https:') errors.push(`${where}: price_ref URL must use https`);
    } catch {
      errors.push(`${where}: price_ref must be a valid https URL or an evidence/... path`);
    }
    return;
  }
  if (rawPath.startsWith('evidence/')) {
    validateEvidencePath(rawPath, rootDir, where, errors);
    return;
  }
  errors.push(`${where}: price_ref must be a public https:// price URL or an evidence/... path (or null when unregistered)`);
}

function isIsoTimestamp(value) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function checkPassTrial(trial, where, kind, errors) {
  if (!isMapping(trial) || trial.status !== 'PASS') return;
  if (trial.real_provider_call !== true) {
    errors.push(`${where}.real_provider_call: PASS requires a real provider call`);
  }
  if (!isIsoTimestamp(trial.completed_at)) {
    errors.push(`${where}.completed_at: PASS requires a valid ISO timestamp`);
  }
  if (!Array.isArray(trial.evidence_paths) || trial.evidence_paths.length === 0) {
    errors.push(`${where}.evidence_paths: PASS requires at least one evidence file`);
  }
  if (kind === 'capability') {
    if (!nonEmptyString(trial.provider_task_id)) {
      errors.push(`${where}.provider_task_id: PASS requires the provider task/request id`);
    }
    return;
  }
  // Job trial.
  const { jobs_total: total, jobs_passed: passed, pass_rate: rate } = trial;
  if (!Number.isInteger(total) || total < 1) {
    errors.push(`${where}.jobs_total: PASS requires at least one real job`);
  }
  if (!Number.isInteger(passed) || passed < 0 || (Number.isInteger(total) && passed > total)) {
    errors.push(`${where}.jobs_passed: must be an integer between 0 and jobs_total`);
  }
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    errors.push(`${where}.pass_rate: PASS requires a numeric pass rate`);
  } else if (Number.isInteger(total) && total > 0) {
    if (Math.abs(rate - passed / total) > 0.011) {
      errors.push(`${where}.pass_rate: must equal jobs_passed / jobs_total within 0.01`);
    }
  }
  if (!nonEmptyString(trial.criteria_ref)) {
    errors.push(`${where}.criteria_ref: PASS requires a predefined acceptance criteria reference`);
  }
}

/**
 * Validate one onboarding request from raw YAML/JSON text.
 *
 * @param {string} text
 * @param {{sourcePath?: string, rootDir?: string}} [options]
 * @returns {{ok: boolean, file: string, errors: string[], summary: object|null}}
 */
export function validateProviderText(text, options = {}) {
  const sourcePath = options.sourcePath || '<input>';
  const rootDir = path.resolve(options.rootDir || DEFAULT_ROOT);
  const errors = [];
  const rawText = String(text).replace(/^\uFEFF/, '');

  // Do this first: a secret must never reach YAML parse error output or schema
  // messages, and no later step is needed once a literal credential is present.
  const secretHits = scanSecrets(rawText);
  if (secretHits.length > 0) {
    return { ok: false, file: sourcePath, errors: secretHits, summary: null };
  }

  let doc;
  try {
    doc = parseYaml(rawText, { maxAliasCount: 100 });
  } catch (error) {
    const firstLine = String(error && error.message ? error.message : error).split(/\r?\n/)[0];
    return { ok: false, file: sourcePath, errors: [`YAML parse error: ${firstLine}`], summary: null };
  }
  if (!isMapping(doc)) {
    return { ok: false, file: sourcePath, errors: ['document root must be a mapping/object'], summary: null };
  }

  findForbiddenKeyErrors(doc, '', errors);

  const validateSchema = getAjvValidator();
  const schemaOk = validateSchema(doc);
  if (!schemaOk && Array.isArray(validateSchema.errors)) {
    for (const schemaError of validateSchema.errors) errors.push(formatAjvError(schemaError));
  }

  const provider = isMapping(doc.provider) ? doc.provider : null;
  const models = Array.isArray(doc.models) ? doc.models.filter((m) => isMapping(m)) : [];
  const rootStatus = typeof doc.status === 'string' ? doc.status : null;
  const trigger = isMapping(doc.trigger) ? doc.trigger : null;
  const approval = isMapping(doc.approval) ? doc.approval : null;

  // Trigger evidence references, when present, must be real files.
  if (trigger && Array.isArray(trigger.evidence_refs)) {
    trigger.evidence_refs.forEach((ref, index) => {
      validateEvidencePath(ref, rootDir, `trigger.evidence_refs[${index}]`, errors);
    });
  }
  if (['CAPABILITY_TRIAL_PENDING', 'JOB_TRIAL_PENDING', 'STAGING_VERIFIED'].includes(rootStatus)) {
    if (!trigger || !Array.isArray(trigger.evidence_refs) || trigger.evidence_refs.length === 0) {
      errors.push(`trigger.evidence_refs: ${rootStatus} requires at least one real gap evidence reference under evidence/`);
    }
  }

  if (provider) {
    // Credential reference names only.
    if (typeof provider.api_key_env === 'string' && !ENV_NAME.test(provider.api_key_env)) {
      errors.push(
        'provider.api_key_env: must be an environment-variable NAME (uppercase letters/digits/underscore), never a credential value',
      );
    }
    if (Array.isArray(provider.api_key_env_aliases)) {
      const seen = new Set([provider.api_key_env]);
      provider.api_key_env_aliases.forEach((name, index) => {
        if (typeof name === 'string' && !ENV_NAME.test(name)) {
          errors.push(`provider.api_key_env_aliases[${index}]: must be an environment-variable NAME, never a credential value`);
        }
        if (seen.has(name)) {
          errors.push(`provider.api_key_env_aliases[${index}]: duplicate of another primary/alias credential name`);
        }
        seen.add(name);
      });
    }

    // Provider/model billing consistency and gates.
    const perGeneration = provider.billing_mode === 'per_generation' || models.some((m) => m.billing_mode === 'per_generation');
    if (perGeneration) {
      if (provider.gated !== true) errors.push('provider.gated: per_generation billing requires gated:true');
      models.forEach((m, index) => {
        if (m.gated !== true) errors.push(`models[${index}].gated: per_generation billing requires gated:true`);
      });
    }
    if (provider.cost_status !== 'CONFIRMED' && provider.gated !== true) {
      errors.push('provider.gated: billing is NOT_CONFIRMED; gate it (gated:true) so the budget treats calls as paid');
    }
    if (provider.cost_status === 'CONFIRMED') {
      models.forEach((m, index) => {
        if (m.cost_status !== 'CONFIRMED') {
          errors.push(`models[${index}].cost_status: must be CONFIRMED when provider.cost_status is CONFIRMED`);
        }
      });
      if (!isMapping(provider.quota) || provider.quota.status !== 'CONFIRMED') {
        errors.push('provider.quota.status: must be CONFIRMED when provider.cost_status is CONFIRMED');
      }
    }
    if (isMapping(provider.quota) && provider.quota.status === 'CONFIRMED') {
      if (typeof provider.quota.total !== 'number') {
        errors.push('provider.quota.total: required when quota.status is CONFIRMED');
      }
      if (typeof provider.quota.used_actual !== 'number') {
        errors.push('provider.quota.used_actual: required when quota.status is CONFIRMED');
      }
      if (provider.billing_mode === 'subscription_quota' && !nonEmptyString(provider.quota.reset_cycle)) {
        errors.push('provider.quota.reset_cycle: required for a confirmed subscription_quota');
      }
    }
    models.forEach((m, index) => {
      if (m.billing_mode !== provider.billing_mode) {
        errors.push(`models[${index}].billing_mode: must match provider.billing_mode "${provider.billing_mode}"`);
      }
      if (m.cost_status !== 'CONFIRMED' && m.gated !== true) {
        errors.push(`models[${index}].gated: billing is NOT_CONFIRMED; gate it (gated:true)`);
      }
      if (m.cost_status === 'CONFIRMED' && !nonEmptyString(m.price_ref)) {
        errors.push(`models[${index}].price_ref: required when cost_status is CONFIRMED`);
      }
      if (m.price_ref !== null && m.price_ref !== undefined) {
        validatePriceRef(m.price_ref, rootDir, `models[${index}].price_ref`, errors);
      }
    });

    // Default model consistency.
    const defaultFlagged = models.filter((m) => m.default_model === true);
    if (defaultFlagged.length !== 1) {
      errors.push(`models: exactly one model must have default_model:true (found ${defaultFlagged.length})`);
    }
    if (typeof provider.default_model === 'string') {
      const matches = models.filter((m) => m.id === provider.default_model);
      if (matches.length === 0) {
        errors.push(`provider.default_model: no model has id "${provider.default_model}"`);
      }
      if (defaultFlagged.length === 1 && defaultFlagged[0].id !== provider.default_model) {
        errors.push('provider.default_model: must equal the id of the model flagged default_model:true');
      }
    }

    // Unique model ids and capability/modality coherence.
    const seenIds = new Set();
    models.forEach((m, index) => {
      if (typeof m.id === 'string') {
        if (seenIds.has(m.id)) errors.push(`models[${index}].id: duplicate model id "${m.id}"`);
        seenIds.add(m.id);
      }
      const caps = Array.isArray(m.capabilities) ? m.capabilities : [];
      if (m.modality === 'text' && !caps.includes('text')) {
        errors.push(`models[${index}].capabilities: text modality requires "text"`);
      }
      if (m.modality === 'vision') {
        if (!caps.includes('text')) errors.push(`models[${index}].capabilities: vision modality requires "text"`);
        if (!caps.includes('image_input')) errors.push(`models[${index}].capabilities: vision modality requires "image_input"`);
      }
      if (m.modality === 'image' && !caps.includes('image_generation')) {
        errors.push(`models[${index}].capabilities: image modality requires "image_generation"`);
      }
      if (m.modality === 'video' && !caps.includes('video_generation')) {
        errors.push(`models[${index}].capabilities: video modality requires "video_generation"`);
      }
      if (m.modality === 'speech' && !caps.includes('speech_generation') && !caps.includes('speech_recognition')) {
        errors.push(`models[${index}].capabilities: speech modality requires "speech_generation" or "speech_recognition"`);
      }
      if (m.context_tokens !== null && m.context_tokens !== undefined) {
        if (!Number.isInteger(m.context_tokens) || m.context_tokens <= 0) {
          errors.push(`models[${index}].context_tokens: must be a positive integer when provided`);
        }
      }
      if (m.max_output_tokens !== null && m.max_output_tokens !== undefined) {
        if (!Number.isInteger(m.max_output_tokens) || m.max_output_tokens <= 0) {
          errors.push(`models[${index}].max_output_tokens: must be a positive integer when provided`);
        }
      }
      if (
        Number.isInteger(m.context_tokens) &&
        Number.isInteger(m.max_output_tokens) &&
        m.max_output_tokens > m.context_tokens
      ) {
        errors.push(`models[${index}].max_output_tokens: must not exceed context_tokens`);
      }

      // Trial evidence paths: every cited file, even on a pending record, must
      // be a real non-fixture file if it is listed.
      if (isMapping(m.trials)) {
        for (const kind of ['capability', 'job']) {
          const trial = m.trials[kind];
          if (!isMapping(trial)) continue;
          if (Array.isArray(trial.evidence_paths)) {
            trial.evidence_paths.forEach((evidencePath, evidenceIndex) => {
              validateEvidencePath(evidencePath, rootDir, `models[${index}].trials.${kind}.evidence_paths[${evidenceIndex}]`, errors);
            });
          }
          checkPassTrial(trial, `models[${index}].trials.${kind}`, kind, errors);
        }
      }
    });

    if (provider.kind === 'openai_compatible') {
      if (typeof provider.base_url === 'string') {
        let url = null;
        try {
          url = new URL(provider.base_url);
        } catch {
          errors.push('provider.base_url: must be a valid URL');
        }
        if (url) {
          if (url.protocol !== 'https:') {
            errors.push('provider.base_url: OpenAI-compatible endpoint must use https');
          }
          if (url.username || url.password) {
            errors.push('provider.base_url: must not embed credentials in the URL');
          }
          if (url.search || url.hash) {
            errors.push('provider.base_url: must not include a query string or fragment');
          }
          if (!url.pathname || url.pathname === '/') {
            errors.push('provider.base_url: must include the endpoint version path, for example /v1');
          }
        }
      }
      if (!isMapping(provider.compat) || typeof provider.compat.supports_developer_role !== 'boolean') {
        errors.push('provider.compat.supports_developer_role: required boolean for an OpenAI-compatible provider');
      }
      models.forEach((m, index) => {
        if (!['text', 'vision'].includes(m.modality)) {
          errors.push(`models[${index}].modality: openai_compatible onboarding accepts text/vision models only; use kind dsh_plugin for image/video/speech`);
        }
        if (Array.isArray(m.capabilities) && !m.capabilities.includes('text')) {
          errors.push(`models[${index}].capabilities: OpenAI-compatible text/vision models require "text"`);
        }
      });
    }
    if (provider.kind === 'dsh_plugin' && isMapping(provider.plugin)) {
      if (provider.plugin.default_model !== provider.default_model) {
        errors.push('provider.plugin.default_model: must match provider.default_model');
      }
    }
  }

  // Approval sanity.
  if (approval) {
    if (approval.paid_calls_approved === true && approval.founder_approved !== true) {
      errors.push('approval.paid_calls_approved: cannot be true without approval.founder_approved:true');
    }
    if (approval.founder_approved === true && !nonEmptyString(approval.approved_ref)) {
      errors.push('approval.approved_ref: required when approval.founder_approved is true');
    }
  }

  // STAGING_VERIFIED: no promotion without real capability + job trials.
  const anyStagingModel = models.some((m) => m.status === 'STAGING_VERIFIED');
  const overallStaging = rootStatus === 'STAGING_VERIFIED';
  if (anyStagingModel && !overallStaging) {
    errors.push('status: request must be STAGING_VERIFIED when any model is STAGING_VERIFIED');
  }
  const stagingModels = overallStaging ? models : models.filter((m) => m.status === 'STAGING_VERIFIED');
  if (overallStaging) {
    if (!provider) errors.push('provider: STAGING_VERIFIED requires a provider');
    if (models.length === 0) errors.push('models: STAGING_VERIFIED requires at least one model');
    models.forEach((m, index) => {
      if (m.status !== 'STAGING_VERIFIED') {
        errors.push(`models[${index}].status: must be STAGING_VERIFIED when the request is STAGING_VERIFIED (got ${JSON.stringify(m.status)})`);
      }
    });
  }
  stagingModels.forEach((m, index) => {
    const actualIndex = models.indexOf(m);
    const where = `models[${actualIndex >= 0 ? actualIndex : index}]`;
    const trials = isMapping(m.trials) ? m.trials : {};
    const capability = isMapping(trials.capability) ? trials.capability : null;
    const job = isMapping(trials.job) ? trials.job : null;

    if (!capability || capability.status !== 'PASS') {
      errors.push(`${where}.trials.capability.status: STAGING_VERIFIED requires a PASS real capability trial`);
    } else {
      if (!nonEmptyString(capability.provider_task_id)) {
        errors.push(`${where}.trials.capability.provider_task_id: STAGING_VERIFIED requires a provider task/request id`);
      }
      if (!Array.isArray(capability.evidence_paths) || capability.evidence_paths.length === 0) {
        errors.push(`${where}.trials.capability.evidence_paths: STAGING_VERIFIED requires real trial evidence`);
      }
    }
    if (!job || job.status !== 'PASS') {
      errors.push(`${where}.trials.job.status: STAGING_VERIFIED requires a PASS real job trial`);
    } else {
      if (!Array.isArray(job.evidence_paths) || job.evidence_paths.length === 0) {
        errors.push(`${where}.trials.job.evidence_paths: STAGING_VERIFIED requires real job-trial evidence`);
      }
      if (Number.isInteger(job.jobs_total) && job.jobs_total < 5) {
        errors.push(`${where}.trials.job.jobs_total: STAGING_VERIFIED requires at least 5 real jobs (plan §6 step 4: 5–10)`);
      }
      if (!nonEmptyString(job.criteria_ref)) {
        errors.push(`${where}.trials.job.criteria_ref: STAGING_VERIFIED requires a predefined acceptance criteria reference`);
      }
    }
    if (m.status !== 'STAGING_VERIFIED') {
      errors.push(`${where}.status: must be STAGING_VERIFIED when its trial evidence is used for promotion`);
    }
    if (m.billing_mode === 'per_generation' && !nonEmptyString(m.price_ref)) {
      errors.push(`${where}.price_ref: per_generation requires a recorded price_ref before STAGING_VERIFIED`);
    }
    if (provider && provider.kind === 'openai_compatible' && ['text', 'vision'].includes(m.modality)) {
      if (!(Number.isInteger(m.context_tokens) && m.context_tokens > 0)) {
        errors.push(`${where}.context_tokens: OpenAI-compatible text/vision models must declare a positive context_tokens before STAGING_VERIFIED`);
      }
      if (!(Number.isInteger(m.max_output_tokens) && m.max_output_tokens > 0)) {
        errors.push(`${where}.max_output_tokens: OpenAI-compatible text/vision models must declare a positive max_output_tokens before STAGING_VERIFIED`);
      }
    }
  });

  const summary = {
    provider_id: provider && typeof provider.id === 'string' ? provider.id : null,
    status: rootStatus,
    model_count: models.length,
    billing_mode: provider && typeof provider.billing_mode === 'string' ? provider.billing_mode : null,
    cost_status: provider && typeof provider.cost_status === 'string' ? provider.cost_status : null,
    gated: provider && typeof provider.gated === 'boolean' ? provider.gated : null,
  };

  return {
    ok: errors.length === 0,
    file: sourcePath,
    errors: [...new Set(errors)],
    summary,
  };
}

/**
 * Validate one onboarding request file.
 */
export function validateProviderFile(filePath, options = {}) {
  const resolved = path.resolve(filePath);
  let text;
  try {
    text = fs.readFileSync(resolved, 'utf8');
  } catch (error) {
    return {
      ok: false,
      file: filePath,
      errors: [`I/O error: cannot read file (${error && error.code ? error.code : 'read failed'})`],
      summary: null,
    };
  }
  return validateProviderText(text, { ...options, sourcePath: filePath });
}

function usage() {
  return [
    'Usage: node tools/validate-routing-provider.mjs <request.yaml|request.json> [...] [--root <dir>] [--json]',
    '',
    'Validates ArmyWan v5 provider-onboarding requests offline. Never calls a provider.',
    'Exit codes: 0 valid, 1 validation errors, 2 usage or I/O error.',
  ].join('\n');
}

function parseArgs(argv) {
  const paths = [];
  let rootDir = DEFAULT_ROOT;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--root') {
      const value = argv[i + 1];
      if (!value) return { error: '--root requires a directory path' };
      rootDir = path.resolve(value);
      i += 1;
      continue;
    }
    if (arg.startsWith('--root=')) {
      rootDir = path.resolve(arg.slice('--root='.length));
      continue;
    }
    if (arg.startsWith('-')) return { error: `unknown option: ${arg}` };
    paths.push(arg);
  }
  if (paths.length === 0) return { error: 'no onboarding request file was provided' };
  return { paths, rootDir, json };
}

function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  if (parsed.error) {
    process.stderr.write(`ERROR: ${parsed.error}\n\n${usage()}\n`);
    return 2;
  }
  let hadIoError = false;
  const results = parsed.paths.map((filePath) => {
    const result = validateProviderFile(filePath, { rootDir: parsed.rootDir });
    if (result.errors.some((error) => error.startsWith('I/O error:'))) hadIoError = true;
    return result;
  });
  const ok = results.every((result) => result.ok);

  if (parsed.json) {
    process.stdout.write(`${JSON.stringify({ ok, results }, null, 2)}\n`);
  } else {
    for (const result of results) {
      if (result.ok) {
        const s = result.summary || {};
        process.stdout.write(
          `VALID ${result.file} — provider=${s.provider_id} models=${s.model_count} status=${s.status} billing_mode=${s.billing_mode} cost_status=${s.cost_status} gated=${s.gated}\n`,
        );
      } else {
        process.stdout.write(`INVALID ${result.file}\n`);
        for (const error of result.errors) process.stdout.write(`  - ${error}\n`);
      }
    }
  }
  if (ok) return 0;
  return hadIoError ? 2 : 1;
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  process.exitCode = main(process.argv.slice(2));
}
