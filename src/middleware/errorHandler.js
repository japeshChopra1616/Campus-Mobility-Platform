/**
 * errorHandler.js — turns every error into a clean JSON response.
 *
 * Anywhere in the code we can `throw new HttpError(409, 'Ride already taken')`.
 * Express 5 catches it (even inside async functions) and sends it here.
 * Unexpected errors become a generic 500 so we never leak internal details to users.
 */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Express recognises an error handler because it takes FOUR arguments.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON' });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side' });
}

module.exports = { HttpError, errorHandler };
