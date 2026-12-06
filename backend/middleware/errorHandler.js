const { AppError } = require('../errors/AppError');
const { ERROR_CODES } = require('../errors/errorCodes');

const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      details: err.details || undefined
    });
  }

  console.error('Unhandled error:', err);
  return res.status(500).json({
    error: 'Internal server error',
    code: ERROR_CODES.INTERNAL_ERROR
  });
};

module.exports = { errorHandler };