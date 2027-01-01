/**
 * ArmyWan-OS v3 workforce package (RQ-310).
 *
 * Public surface: role profile validation, assigned_roles binding validation,
 * advisor default-off gating, synthetic trial fixtures and the drill runner.
 * Read-only with respect to the model registry: it never releases a model.
 */
export * from './constants.mjs';
export * from './profiles.mjs';
export * from './bindings.mjs';
export * from './trials.mjs';
export * from './advisors.mjs';
export * from './drill.mjs';
