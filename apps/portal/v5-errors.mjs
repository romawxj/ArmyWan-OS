export class V5Error extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = 'V5Error';
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function v5BadRequest(code, message, details) { return new V5Error(400, code, message, details); }
export function v5NotFound(message = '没有找到这张工单。') { return new V5Error(404, 'ORDER_NOT_FOUND', message); }
export function v5Conflict(code, message, details) { return new V5Error(409, code, message, details); }
