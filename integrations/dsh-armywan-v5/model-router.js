/**
 * ArmyWan v5 preset model router (Phase 0).
 *
 * DSH's agent-default-model is process wide (one `model` config for every
 * session).  ArmyWan needs a per-preset binding (requirements §5.2), so every
 * preset in `cordis.patch.yml` carries one `armywan-model-router` row with
 * `{ provider, model }` for that post.  When the scoped `agent/created` event
 * fires we call `agent.model.select({ provider, model })`.  AgentModel.select
 * appends a `model/selection` event; it is a no-op when the recorded
 * selection is already equal.  See docs/v5/phase0.md for the source anchors.
 *
 * This module is ESM with the same named-export convention as the shipped
 * DSH plugins (`name`, `inject`, `apply`).  No dependencies.
 */
export const name = 'armywan-model-router';
export const inject = [];

export const ARMYWAN_ROUTER_VERSION = '1.0.0-phase0';

/**
 * @param {object} ctx   cordis context scoped to the preset group
 * @param {{provider?: string, model?: string}} config
 */
export function apply(ctx, config = {}) {
  const provider = config && typeof config.provider === 'string' ? config.provider : '';
  const model = config && typeof config.model === 'string' ? config.model : '';
  if (!provider || !model) {
    // A router row without a target must never guess a fallback model: §5.2
    // forbids falling back to a CPU/heuristic model path silently.
    if (ctx && typeof ctx.logger === 'function') {
      const logger = ctx.logger('armywan-model-router');
      logger.warn('[armywan-model-router] missing provider/model in config; router idle');
    }
    return;
  }

  const select = (agent) => {
    if (!agent || !agent.model || typeof agent.model.select !== 'function') return false;
    try {
      agent.model.select({ provider, model });
      return true;
    } catch (error) {
      // A selection failure is recorded but never triggers a cross-model
      // fallback; the preset keeps its default model and the event log shows
      // the real error.
      if (ctx && typeof ctx.logger === 'function') {
        const logger = ctx.logger('armywan-model-router');
        logger.warn('[armywan-model-router] model.select failed', { provider, model, error });
      }
      return false;
    }
  };

  ctx.on('agent/created', (payload) => {
    const agent = payload && payload.agent ? payload.agent : payload;
    const source = payload && payload.source ? payload.source : 'unknown';
    const applied = select(agent);
    if (ctx && typeof ctx.logger === 'function') {
      const logger = ctx.logger('armywan-model-router');
      logger.info('[armywan-model-router] bind', { provider, model, source, applied });
    }
  });
}

export default { name, inject, apply };
