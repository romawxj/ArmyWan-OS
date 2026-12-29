export class ArmyWanError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ArmyWanError';
    this.code = code;
    this.details = details;
  }
}

export function invariant(condition, code, message, details = {}) {
  if (!condition) throw new ArmyWanError(code, message, details);
}
