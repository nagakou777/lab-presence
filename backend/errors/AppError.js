const { ERROR_CODES } = require('./errorCodes');

class AppError extends Error {
  constructor(message, statusCode = 500, code = ERROR_CODES.INTERNAL_ERROR, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message || 'Validation failed', 400, ERROR_CODES.VALIDATION_ERROR, details);
    this.name = 'ValidationError';
  }
}

class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, 404, ERROR_CODES.NOT_FOUND);
    this.name = 'NotFoundError';
  }
}

class ConflictError extends AppError {
  constructor(message = 'Conflict') {
    super(message, 409, ERROR_CODES.CONFLICT);
    this.name = 'ConflictError';
  }
}

class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, 403, ERROR_CODES.FORBIDDEN);
    this.name = 'ForbiddenError';
  }
}

class TooManyRequestsError extends AppError {
  constructor(message = 'Too many requests') {
    super(message, 429, ERROR_CODES.TOO_MANY_REQUESTS);
    this.name = 'TooManyRequestsError';
  }
}

module.exports = {
  AppError,
  TooManyRequestsError,
  ValidationError,
  NotFoundError,
  ConflictError,
  ForbiddenError
};