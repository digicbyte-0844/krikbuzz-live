/**
 * JWT helpers. Tokens are signed with HS256 and carry only what the server
 * needs on every request: user id, role and display name. The role inside the
 * token is set by the server at login, never taken from the client.
 */
import jwt from 'jsonwebtoken';

export function signToken(user, config) {
  return jwt.sign({ sub: String(user.id), role: user.role, name: user.name }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.jwtExpiresIn,
    issuer: 'krikbuzz-live',
  });
}

/** Returns the decoded claims, or null when the token is missing, expired or tampered with. */
export function verifyToken(token, config) {
  if (!token) return null;
  try {
    const claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], issuer: 'krikbuzz-live' });
    return { id: Number(claims.sub), role: claims.role, name: claims.name };
  } catch {
    return null;
  }
}
