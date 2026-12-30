import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { readYaml, validateDeclaration } from '../policy-engine/index.mjs';

export class CapabilityRegistry {
  constructor(registry, root) {
    this.registry = registry;
    this.root = root;
    this.byId = new Map(registry.capabilities.map((c) => [c.id, c]));
  }

  static fromRoot(root) {
    validateDeclaration(root, 'capabilities/registry.yaml', 'schemas/capability-registry.schema.json');
    const registry = readYaml(resolve(root, 'capabilities/registry.yaml'));
    const ids = new Set();
    for (const c of registry.capabilities) {
      if (ids.has(c.id)) throw new Error(`duplicate capability ${c.id}`); ids.add(c.id);
      if (c.status === 'reviewed' && (!c.entry || !existsSync(resolve(root, c.entry)))) throw new Error(`reviewed capability ${c.id} has no local entry`);
      if (c.requires_release_flag && !(c.requires_release_flag in registry.release_flags)) throw new Error(`unknown flag on ${c.id}`);
    }
    return new CapabilityRegistry(registry, root);
  }

  list() { return this.registry.capabilities.map((c) => ({ ...c })); }
  get(id) { return this.byId.get(id); }

  requireUsable(id, flags) {
    const c = this.byId.get(id);
    if (!c) throw Object.assign(new Error(`CAPABILITY_NOT_REGISTERED ${id}`), { code: 'CAPABILITY_NOT_REGISTERED' });
    if (c.status !== 'reviewed') throw Object.assign(new Error(`CAPABILITY_NOT_AVAILABLE ${id} (${c.status})`), { code: 'CAPABILITY_NOT_AVAILABLE' });
    if (c.requires_release_flag && flags?.[c.requires_release_flag] !== true) {
      throw Object.assign(new Error(`CAPABILITY_FLAG_CLOSED ${id}:${c.requires_release_flag}`), { code: 'CAPABILITY_FLAG_CLOSED' });
    }
    return c;
  }
}
