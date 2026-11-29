export interface ErrorDetail {
  field: string;
  message: string;
}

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
    super(400, 'VALIDATION_ERROR', 'Request is invalid', [{ field, message }]);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Missing or invalid access token') {
    super(401, 'UNAUTHORIZED', message);
  }
}

export class ActivityNotFoundError extends AppError {
  constructor() {
    super(404, 'ACTIVITY_NOT_FOUND', 'Activity not found');
  }
}

export class EntryNotFoundError extends AppError {
  constructor() {
    super(404, 'ENTRY_NOT_FOUND', 'Tracking entry not found');
  }
}

export class ActivityArchivedError extends AppError {
  constructor() {
    super(409, 'ACTIVITY_ARCHIVED', 'Archived activities cannot be tracked');
  }
}

export class ConcurrentUpdateError extends AppError {
  constructor() {
    super(409, 'CONCURRENT_UPDATE', 'This entry was changed at the same time by another request, please retry');
  }
}

export class DependencyUnavailableError extends AppError {
  constructor(dependency: string) {
    super(503, 'DEPENDENCY_UNAVAILABLE', `${dependency} is not reachable right now, please retry`);
  }
}
