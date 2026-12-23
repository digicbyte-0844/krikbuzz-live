/**
 * Auth middleware.
 *
 *   authenticate  - reads "Authorization: Bearer <jwt>" on every request and
 *                   sets req.user (or leaves it null). Never rejects.
 *   requireAuth   - 401 when there is no valid token.
 *   requireRole   - 403 when the user's role is not allowed. Always placed
 *                   after requireAuth, so 401 (who are you?) and 403 (you may
 *                   not) stay distinct.
 */
import { verifyToken } from './tokens.js';
import { forbidden, unauthorized } from '../http/errors.js';

export function bearerToken(req) {
  const header = req.get('authorization') || '';
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token.trim() : null;
}

export function authenticate(config) {
  return (req, _res, next) => {
    req.user = verifyToken(bearerToken(req), config);
    next();
  };
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(unauthorized());
  next();
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden(`Requires role: ${roles.join(' or ')}`));
    next();
  };
}
