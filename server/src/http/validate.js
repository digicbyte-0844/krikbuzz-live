import { badRequest } from './errors.js';

/** Parse a request body with a zod schema or throw a 400 listing each bad field. */
export function parseBody(schema, body) {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    throw badRequest('Invalid request body', details);
  }
  return result.data;
}
