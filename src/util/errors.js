// Small set of typed errors services can throw and routes can translate
// into the right HTTP status, without every route hand-rolling its own
// status-code logic.

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.statusCode = 400;
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "NotFoundError";
    this.statusCode = 404;
  }
}

export class ConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConflictError";
    this.statusCode = 409;
  }
}

// Rate-limited by the 24h withdrawal rule. Carries retryAfter (the
// timestamp the caller can retry at) so the response body can surface it,
// not just the message.
export class TooSoonError extends Error {
  constructor(message, retryAfter) {
    super(message);
    this.name = "TooSoonError";
    this.statusCode = 429;
    this.retryAfter = retryAfter;
  }
}
