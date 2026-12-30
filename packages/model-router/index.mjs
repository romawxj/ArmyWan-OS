import { resolve } from 'node:path';
import { readYaml, validateDeclaration } from '../policy-engine/index.mjs';

/**
 * Routing is declarative and denies paid/external adapters while the paid flag
 * is closed.  Adapters are contracts; this module performs no network call.
 */
export class ModelRouter {
  constructor(registry, policy) {
    this.registry = registry;
    this.policy = policy;
    this.adapters = new Map(registry.adapters.map((a) => [a.id, a]));
  }

  static fromRoot(root, policy) {
    validateDeclaration(root, 'integrations/model-adapters.yaml', 'schemas/model-adapters.schema.json');
    return new ModelRouter(readYaml(resolve(root, 'integrations/model-adapters.yaml')), policy);
  }

  list() { return [...this.adapters.values()].map((a) => ({ ...a })); }

  route({ kind, capability = null, allowedModels = [], allowPaid = false }) {
    const candidates = [...this.adapters.values()].filter((a) => a.kind === kind
      && (!capability || a.capabilities.includes(capability))
      && (allowedModels.length === 0 || allowedModels.includes(a.id)));
    const free = candidates.filter((a) => a.status === 'available' && a.cost_policy === 'free' && a.production === false);
    if (free.length) return free[0];
    const paid = candidates.find((a) => a.cost_policy === 'paid');
    if (paid) {
      if (!allowPaid) throw Object.assign(new Error(`MODEL_ROUTE_BLOCKED paid adapter ${paid.id} requires explicit allowPaid`), { code: 'MODEL_ROUTE_BLOCKED' });
      this.policy?.authorizeAction('paid.call', { costMicros: 1 });
    }
    throw Object.assign(new Error(`MODEL_ROUTE_NOT_FOUND kind=${kind} capability=${capability ?? 'any'}`), { code: 'MODEL_ROUTE_NOT_FOUND' });
  }
}
