/**
 * Cloud drives are outbound adapters over an already verified local package.
 * The local directory is the source of truth; sync never owns delivery state.
 */
export class CloudSyncAdapter {
  constructor({ id }) { this.id = id; }
  /** @returns {Promise<{status:string, remote_ref?:string}>} */
  async push(_request) { throw Object.assign(new Error('CLOUD_ADAPTER_NOT_IMPLEMENTED'), { code: 'CLOUD_ADAPTER_NOT_IMPLEMENTED' }); }
}

export class DisabledCloudAdapter extends CloudSyncAdapter {
  async push() { return { status: 'disabled', reason: 'no cloud adapter is enabled in staging' }; }
}

/**
 * A failed push is reported but never mutates the local package.  Callers
 * should record this receipt separately; it must not change delivery status.
 */
export async function syncThroughAdapter({ packageRoot, packageId, manifestSha256, adapter, files = [] }) {
  if (!adapter || typeof adapter.push !== 'function') throw new Error('CLOUD_ADAPTER_REQUIRED');
  try {
    const result = await adapter.push({ packageRoot, packageId, manifestSha256, files });
    return { adapter: adapter.id ?? 'unknown', status: result?.status ?? 'ok', local_is_source_of_truth: true, local_mutated: false, remote_ref: result?.remote_ref ?? null };
  } catch (error) {
    return { adapter: adapter.id ?? 'unknown', status: 'failed', local_is_source_of_truth: true, local_mutated: false, error: { code: error?.code ?? 'CLOUD_SYNC_FAILED', message: error?.message ?? String(error) } };
  }
}
