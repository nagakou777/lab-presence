const { ValidationError } = require('../errors/AppError');

const formatZodErrors = (zodError) => zodError.issues.map((issue) => ({
  path: issue.path.join('.'),
  message: issue.message,
  code: issue.code
}));

const validate = (schema) => (req, res, next) => {
  const parsed = schema.safeParse({
    body: req.body,
    query: req.query,
    params: req.params
  });

  if (!parsed.success) {
    return next(new ValidationError('Invalid request data', formatZodErrors(parsed.error)));
  }

  req.validated = parsed.data;
  return next();
};

module.exports = { validate };