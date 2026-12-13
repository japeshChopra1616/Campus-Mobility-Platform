/**
 * auth.js — RBAC (Role-Based Access Control) middleware.
 *
 * "Middleware" = a function that runs BEFORE the route handler. It can let the request
 * continue (call next()) or stop it (send an error response).
 *
 * Two steps, two different errors:
 *   authenticate      -> WHO are you?          No/bad token     -> 401 Unauthorized
 *   requireRole(...)  -> are you ALLOWED here? Wrong role       -> 403 Forbidden
 *
 * Usage in a route file:
 *   router.post('/:id/accept', authenticate, requireRole('driver'), handler)
 */
const { verifyToken } = require('../utils/token');
const { HttpError } = require('./errorHandler');

function authenticate(req, res, next) {
  // Normal requests send:  Authorization: Bearer <token>
  // The browser's EventSource (used for SSE) cannot set headers, so it sends ?token=<token>.
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.query.token;

  const payload = verifyToken(token);
  if (!payload) return next(new HttpError(401, 'Please log in'));

  // From here on, every handler knows exactly who is calling, from a source they can't fake.
  req.user = { id: payload.sub, name: payload.name, role: payload.role };
  next();
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!allowedRoles.includes(req.user.role)) {
      return next(new HttpError(403, `Only ${allowedRoles.join(' or ')} accounts can do this`));
    }
    next();
  };
}

module.exports = { authenticate, requireRole };
