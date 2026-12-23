/**
 * Every error the API returns has the same shape:
 *   { "error": { "code": "PREDICTION_LOCKED", "message": "...", "details": ... } }
 */
export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, details) => new HttpError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = 'Authentication required') => new HttpError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = 'You do not have permission to do this') => new HttpError(403, 'FORBIDDEN', message);
export const notFound = (message = 'Not found') => new HttpError(404, 'NOT_FOUND', message);
export const conflict = (code, message) => new HttpError(409, code, message);

export function errorHandler(log) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, _next) => {
    if (err instanceof HttpError) {
      if (err.headers) res.set(err.headers);
      return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Request body is not valid JSON' } });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request body is too large' } });
    }
    // A token can outlive its account: the user row it points to is gone.
    if (err?.code === '23503') {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'This account no longer exists' } });
    }
    // Values Postgres cannot store: a NUL character, or a number out of range.
    if (err?.code === '22021' || err?.code === '22003') {
      return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'The request contains an invalid value' } });
    }
    // Other client errors raised by Express itself, such as a malformed URL.
    if (err?.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: { code: 'BAD_REQUEST', message: 'Malformed request' } });
    }
    log.error('unhandled error', { path: req.path, err: err?.message, stack: err?.stack });
    return res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
  };
}
