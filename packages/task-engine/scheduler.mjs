/**
 * Pure scheduling policy helpers.  The engine owns concurrency accounting;
 * these functions make priority and fair-share ordering independently testable.
 */
export function compareCandidates(a, b, served) {
  if (b.priority !== a.priority) return b.priority - a.priority;
  const sa = served.get(a.caseId) ?? 0;
  const sb = served.get(b.caseId) ?? 0;
  if (sa !== sb) return sa - sb;
  if (a.caseId !== b.caseId) return a.caseId.localeCompare(b.caseId);
  return a.position - b.position;
}

export class PoolCapacity {
  constructor(limits) { this.limits = new Map(limits); this.active = new Map(); }
  available(pool) { return (this.active.get(pool) ?? 0) < (this.limits.get(pool) ?? 0); }
  acquire(pool) {
    if (!this.available(pool)) return false;
    this.active.set(pool, (this.active.get(pool) ?? 0) + 1);
    return true;
  }
  release(pool) {
    const n = this.active.get(pool) ?? 0;
    if (n <= 0) throw new Error(`POOL_RELEASE_UNDERFLOW ${pool}`);
    this.active.set(pool, n - 1);
  }
  snapshot() { return Object.fromEntries(this.active); }
}

/** Small deterministic round-robin for same-priority item queues. */
export class FairQueue {
  constructor() { this.items = []; this.served = new Map(); }
  push(item) { this.items.push(item); }
  pop() {
    if (!this.items.length) return null;
    this.items.sort((a, b) => compareCandidates(a, b, this.served));
    const item = this.items.shift();
    this.served.set(item.caseId, (this.served.get(item.caseId) ?? 0) + 1);
    return item;
  }
  get size() { return this.items.length; }
}
