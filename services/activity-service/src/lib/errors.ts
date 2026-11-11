export interface ErrorDetail {
  field: string;
  message: string;
}

/** Errors with an HTTP status and a stable machine-readable code. */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class ValidationError extends AppError {
  constructor(field: string, message: string) {
    super(400, 'VALIDATION_ERROR', 'Request body is invalid', [{ field, message }]);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Missing or invalid access token') {
    super(401, 'UNAUTHORIZED', message);
  }
}

export class ActivityNotFoundError extends AppError {
  constructor() {
    // Also used for activities that belong to another user, so ids can't be probed
    super(404, 'ACTIVITY_NOT_FOUND', 'Activity not found');
  }
}

export class DuplicateActivityError extends AppError {
  constructor(name: string) {
    super(409, 'DUPLICATE_ACTIVITY', `You already have an active habit named "${name}"`);
  }
}

export class ActivityArchivedError extends AppError {
  constructor() {
    super(409, 'ACTIVITY_ARCHIVED', 'Archived activities cannot be changed');
  }
}
