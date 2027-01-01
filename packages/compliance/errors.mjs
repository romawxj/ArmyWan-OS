// RQ-307 — compliance preflight error types.

export class ComplianceError extends Error {
  constructor(message, code, details = null) {
    super(message);
    this.name = 'ComplianceError';
    this.code = code;
    this.details = details;
  }
}

export class CompliancePolicyError extends ComplianceError {
  constructor(message, details = null) {
    super(message, 'COMPLIANCE_POLICY_INVALID', details);
    this.name = 'CompliancePolicyError';
  }
}

export class ComplianceInputError extends ComplianceError {
  constructor(message, issues = []) {
    super(message, 'COMPLIANCE_INPUT_INVALID', { issues });
    this.name = 'ComplianceInputError';
    this.issues = issues;
  }
}

export class ComplianceBlockedError extends ComplianceError {
  constructor(message, details = {}) {
    super(message, 'COMPLIANCE_BLOCKED', details);
    this.name = 'ComplianceBlockedError';
    this.blocked_by = details.blocked_by ?? [];
  }
}
