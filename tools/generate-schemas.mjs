#!/usr/bin/env node
/** Authoring helper: emits the canonical v1 JSON Schemas into governance/schemas. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(ROOT, 'governance/schemas'); mkdirSync(out, { recursive: true });
const S = (name, title, required, properties, extra = {}) => ({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: `https://armywan.local/schemas/${name}.schema.json`,
  title, type: 'object', required, properties, additionalProperties: false, ...extra,
});
const str = (description) => ({ type: 'string', minLength: 1, description });
const time = (description) => ({ type: 'string', format: 'date-time', description });
const schemas = {
  'case': S('case', 'Case', ['id', 'title', 'brief', 'phase'], {
    id: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{2,63}$' }, title: str('Short case title'), brief: str('Founder brief verbatim'),
    phase: { enum: ['draft', 'exploring', 'converging', 'founder_locked', 'baseline_ready', 'closed'] },
    direction_id: { type: ['string', 'null'] }, baseline_revision: { type: ['string', 'null'] }, created_at: time(), updated_at: time(),
  }),
  'planning': S('planning', 'Planning record', ['case_id', 'opportunities', 'directions', 'recommendation'], {
    case_id: str(), opportunities: { type: 'array', minItems: 8, items: { type: 'object', required: ['id', 'text'], properties: { id: str(), text: str() }, additionalProperties: false } },
    directions: { type: 'array', minItems: 3, maxItems: 5, items: { type: 'object', required: ['id', 'text'], properties: { id: str(), text: str(), counterargument: { type: 'string' } }, additionalProperties: true } },
    recommendation: str(), questions: { type: 'array', maxItems: 3, items: str() },
  }),
  'member': S('member', 'Organization member', ['id', 'name', 'role', 'department', 'status'], { id: str(), name: str(), role: str(), department: str(), status: { enum: ['active', 'resting', 'proposed'] }, capabilities: { type: 'array', items: str() } }),
  'approval': S('approval', 'ArmyWan approval receipt payload', ['version', 'id', 'action', 'subject_hash', 'scope', 'approver', 'issued_at', 'expires_at', 'nonce'], {
    version: { const: 'armywan.approval.v1' }, id: str(), action: str(), subject_hash: { type: 'string', pattern: '^[a-f0-9]{64}$' }, scope: str(), approver: str(), issued_at: time(), expires_at: time(), nonce: str(),
  }),
  'acceptance': S('acceptance', 'Independent acceptance verdict', ['id', 'case_id', 'artifact_id', 'reviewer', 'verdict', 'evidence_refs', 'created_at'], { id: str(), case_id: str(), artifact_id: str(), reviewer: { const: 'dc-12' }, verdict: { enum: ['通过', '不通过'] }, evidence_refs: { type: 'array', minItems: 1, items: str() }, created_at: time(), note: { type: 'string' } }),
  'artifact': S('artifact', 'Governed artifact manifest', ['artifact_id', 'kind', 'sha256', 'size_bytes', 'storage_type', 'storage_ref', 'license_ref', 'acceptance_ref', 'internal_only'], { artifact_id: str(), kind: { enum: ['document', 'code', 'image', 'video', 'audio', 'archive', 'model', 'other'] }, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' }, size_bytes: { type: 'integer', minimum: 0 }, storage_type: { enum: ['git', 'external_controlled', 'evidence_bundle'] }, storage_ref: str(), license_ref: str(), acceptance_ref: str(), internal_only: { type: 'boolean' } }),
  'change': S('change', 'Governed change request', ['id', 'summary', 'reason', 'risk', 'rollback_ref', 'approval_ref'], { id: str(), summary: str(), reason: str(), risk: { enum: ['low', 'medium', 'high'] }, rollback_ref: str(), approval_ref: str(), changed_at: time() }),
  'audit-event': S('audit-event', 'Hash-chained audit event', ['seq', 'ts', 'type', 'actor', 'details_json', 'prev_hash', 'hash'], { seq: { type: 'integer', minimum: 1 }, ts: time(), type: str(), actor: str(), case_id: { type: ['string', 'null'] }, details_json: str(), prev_hash: { type: 'string', pattern: '^[a-f0-9]{64}$' }, hash: { type: 'string', pattern: '^[a-f0-9]{64}$' } }),
  'upgrade': S('upgrade', 'Upgrade assessment', ['from', 'to', 'status', 'evidence_dir', 'rollback_plan'], { from: str(), to: str(), status: { enum: ['SUPPORTED', 'CONDITIONAL', 'BLOCKED', 'UNVERIFIED'] }, evidence_dir: str(), rollback_plan: str(), tested_at: time(), notes: { type: 'string' } }),
  'recovery': S('recovery', 'Recovery record', ['operation', 'source_backup', 'target', 'status', 'started_at', 'checks'], { operation: { enum: ['restore', 'rollback'] }, source_backup: str(), target: str(), status: { enum: ['PASS', 'FAIL', 'BLOCKED'] }, started_at: time(), finished_at: time(), checks: { type: 'array', items: str() } }),
  'account-reference': S('account-reference', 'Account reference containing no secret values', ['id', 'provider', 'owner_role', 'identity_ref', 'scopes', 'status'], { id: str(), provider: str(), owner_role: str(), identity_ref: str(), scopes: { type: 'array', items: str() }, status: { enum: ['authorized', 'reauth_required', 'expired', 'not_configured'] }, health: { enum: ['unknown', 'ok', 'failed'] }, last_checked_at: time() }),
  'mcp-connector': S('mcp-connector', 'MCP connector permission record', ['id', 'name', 'status', 'permissions', 'requires_reauth'], { id: str(), name: str(), status: { enum: ['not_configured', 'configured', 'available', 'failed'] }, permissions: { type: 'array', items: str() }, requires_reauth: { type: 'boolean' }, owner_role: str() }),
  'skill-manifest': S('skill-manifest', 'Skill manifest', ['id', 'name', 'category', 'status', 'entrypoint', 'permissions'], { id: str(), name: str(), category: str(), status: { enum: ['proposed', 'tested', 'installed', 'deprecated'] }, entrypoint: str(), permissions: { type: 'array', items: str() }, tests: { type: 'array', items: str() } }),
};
for (const [name, schema] of Object.entries(schemas)) writeFileSync(resolve(out, `${name}.schema.json`), JSON.stringify(schema, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ ok: true, schemas: Object.keys(schemas).length }));
