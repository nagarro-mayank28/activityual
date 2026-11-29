/**
 * Application errors carry an HTTP status and a stable machine-readable code,
 * so the frontend can react to `code` instead of parsing messages.
 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class EmailAlreadyRegisteredError extends AppError {
  constructor() {
    super(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists');
  }
}

export class InvalidCredentialsError extends AppError {
  constructor() {
    // Same message for "no such user" and "wrong password" to avoid user enumeration
    super(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Missing or invalid access token') {
    super(401, 'UNAUTHORIZED', message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(404, 'NOT_FOUND', message);
  }
}
