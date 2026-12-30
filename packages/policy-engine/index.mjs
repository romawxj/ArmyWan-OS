import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import YAML from 'yaml';
import {
  RELEASE_FLAGS, RELEASE_FLAG_LABELS, BLOCKED_NODE_TYPES, NODE_TYPES,
  PolicyDeniedError, assertReleaseFlagsFalse,
} from '../domain/index.mjs';

export function readYaml(path) {
  const doc = YAML.parseDocument(readFileSync(path, 'utf8'));
  if (doc.errors.length) throw new Error(`${path}: ${doc.errors[0].message}`);
  return doc.toJS();
}

export function readJson(path) { return JSON.parse(readFileSync(path, 'utf8')); }

/** Validate a declaration against its own major-version JSON Schema. */
export function validateDeclaration(root, dataPath, schemaPath) {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
  const schema = readJson(resolve(root, schemaPath));
  const validate = ajv.compile(schema);
  const absolute = resolve(root, dataPath);
  const data = dataPath.endsWith('.json') ? readJson(absolute) : readYaml(absolute);
  if (!validate(data)) {
    throw new Error(`${dataPath} failed ${schemaPath}: ${validate.errors.map((e) => `${e.instancePath} ${e.message}`).join('; ')}`);
  }
  return true;
}

export function loadPolicy(root) {
  const policy = readYaml(resolve(root, 'policies/runtime-policy.yaml'));
  const pools = readYaml(resolve(root, 'policies/worker-pools.yaml'));
  const roles = readYaml(resolve(root, 'roles/roles.yaml'));
  validateDeclaration(root, 'policies/runtime-policy.yaml', 'schemas/runtime-policy.schema.json');
  validateDeclaration(root, 'policies/worker-pools.yaml', 'schemas/worker-pools.schema.json');
  validateDeclaration(root, 'roles/roles.yaml', 'schemas/roles.schema.json');
  assertReleaseFlagsFalse(policy.flags);
  return { policy, pools, roles };
}

/**
 * Fail-closed authorization for a node or an external action.  Staging is
 * useful for local previews, research and text drafts; it is not permission
 * to publish, spend, migrate or switch a live profile.
 */
export class PolicyEngine {
  constructor({ policy, pools, roles }) {
    this.policy = policy;
    this.pools = new Map(pools.pools.map((p) => [p.name, p]));
    this.roles = new Map(roles.roles.map((r) => [r.id, r]));
  }

  static fromRoot(root) { return new PolicyEngine(loadPolicy(root)); }

  role(id) { return this.roles.get(id); }
  pool(name) { return this.pools.get(name); }

  authorizeNode(node, { productId, accountRef } = {}) {
    const deny = (code, message) => { throw new PolicyDeniedError(code, message, { node_id: node.node_id, type: node.type }); };
    const blockedFlag = BLOCKED_NODE_TYPES[node.type];
    if (blockedFlag) {
      if (this.policy.flags[blockedFlag] !== true) deny(RELEASE_FLAG_LABELS[blockedFlag], `${node.type} is disabled by ${blockedFlag}=false`);
      deny('STAGING_POLICY_REQUIRES_RELEASE_GATE', 'architecture delivery never grants external-effect actions');
    }
    if (node.requires_flag && this.policy.flags[node.requires_flag] !== true) {
      deny(RELEASE_FLAG_LABELS[node.requires_flag] || 'REQUIRED_FLAG_DISABLED', `node requires ${node.requires_flag}=true`);
    }
    if (node.production === true || node.effects?.includes('production') || node.effects?.includes('external_publish')) {
      deny('PRODUCTION_DISPATCH_DISABLED', 'production/external effects are closed');
    }
    if ((node.cost_expected_micros ?? 0) > 0 && this.policy.flags.paid_action_allowed !== true) {
      deny('PAID_ACTIONS_DISABLED', 'positive expected model cost is disabled in staging');
    }
    if (!this.policy.allowed_node_types.includes(node.type)) deny('NODE_TYPE_NOT_ALLOWED', `node type ${node.type} is not declared locally`);
    if (!this.roles.has(node.owner_role)) deny('ROLE_NOT_REGISTERED', `owner_role ${node.owner_role} is not registered`);
    const role = this.roles.get(node.owner_role);
    if (!role.allowed_node_types.includes(node.type)) deny('ROLE_NOT_ALLOWED', `${node.owner_role} may not own ${node.type}`);
    if (!role.allowed_pools.includes(node.pool)) deny('ROLE_POOL_NOT_ALLOWED', `${node.owner_role} may not use pool ${node.pool}`);
    if (!this.pools.has(node.pool)) deny('POOL_NOT_REGISTERED', `worker pool ${node.pool} is not registered`);
    if (role.allowed_capabilities?.length && (!Array.isArray(node.capabilities) || !node.capabilities.every((c) => role.allowed_capabilities.includes(c)))) {
      deny('CAPABILITY_NOT_ALLOWED', 'node capabilities are not a subset of the role contract');
    }
    if (node.requires_product_scope === true && !productId) deny('PRODUCT_SCOPE_REQUIRED', 'node requires a product scope');
    if (node.requires_account_scope === true && !accountRef) deny('ACCOUNT_SCOPE_REQUIRED', 'node requires an account reference');
    return { allowed: true, role: role.id, pool: node.pool };
  }

  /** A separate API for effects prevents handlers from smuggling a denied action through a benign node type. */
  authorizeAction(action, { productId, accountRef, costMicros = 0 } = {}) {
    const table = {
      'production.dispatch': 'production_dispatch_allowed',
      'external.publish': 'external_publish_allowed',
      'paid.call': 'paid_action_allowed',
      'migration.apply': 'migration_ready',
      'live.switch_profile': 'live_profile_switch_allowed',
    };
    const flag = table[action];
    if (flag && this.policy.flags[flag] !== true) {
      throw new PolicyDeniedError(RELEASE_FLAG_LABELS[flag], `${action} is disabled by ${flag}=false`);
    }
    if (costMicros > 0 && this.policy.flags.paid_action_allowed !== true) {
      throw new PolicyDeniedError('PAID_ACTIONS_DISABLED', 'paid action is disabled in staging');
    }
    if (action.startsWith('publish.') && !accountRef) {
      throw new PolicyDeniedError('ACCOUNT_SCOPE_REQUIRED', 'publish action requires an account reference');
    }
    if (action.startsWith('production.') && !productId) {
      throw new PolicyDeniedError('PRODUCT_SCOPE_REQUIRED', 'production action requires a product scope');
    }
    return { allowed: true };
  }

  assertStagingRelease(flags) {
    assertReleaseFlagsFalse(flags);
    for (const key of RELEASE_FLAGS) if (flags[key] !== false) throw new PolicyDeniedError('RELEASE_FLAG_OPEN', key);
    return true;
  }
}
