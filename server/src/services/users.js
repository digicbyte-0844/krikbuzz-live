/**
 * User accounts. Passwords are hashed with bcrypt (cost 10). Signup always
 * creates a 'fan'; admins exist only through the seed on boot, so no request
 * body can ever grant itself the admin role.
 */
import bcrypt from 'bcryptjs';
import { UNIQUE_VIOLATION } from '../db/index.js';
import { conflict, unauthorized } from '../http/errors.js';

// Compared against when the email is unknown, so a wrong email and a wrong
// password take the same time (no user enumeration by timing).
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export function publicUser(row) {
  return { id: row.id, email: row.email, name: row.name, role: row.role, createdAt: row.created_at };
}

export function createUserService(db) {
  return {
    async signup({ email, password, name }) {
      const hash = await bcrypt.hash(password, 10);
      try {
        const { rows } = await db.query(
          `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, 'fan') RETURNING *`,
          [email, hash, name],
        );
        return publicUser(rows[0]);
      } catch (err) {
        if (err.code === UNIQUE_VIOLATION) throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
        throw err;
      }
    },

    async login({ email, password }) {
      const { rows } = await db.query(`SELECT * FROM users WHERE email = $1`, [email]);
      const row = rows[0];
      const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
      if (!row || !ok) throw unauthorized('Invalid email or password');
      return publicUser(row);
    },

    async byId(id) {
      const { rows } = await db.query(`SELECT * FROM users WHERE id = $1`, [id]);
      return rows[0] ? publicUser(rows[0]) : null;
    },

    /** Delete an account and everything that belongs to it, all or nothing. */
    async remove(id) {
      await db.tx(async (q) => {
        await q.query(`DELETE FROM chat_messages WHERE user_id = $1`, [id]);
        await q.query(`DELETE FROM predictions WHERE user_id = $1`, [id]);
        await q.query(`DELETE FROM push_subscriptions WHERE user_id = $1`, [id]);
        await q.query(`DELETE FROM users WHERE id = $1`, [id]);
      });
    },

    /** Create or update a seeded account (used for the demo admin and fan). */
    async upsertSeed({ email, password, name, role }) {
      const hash = await bcrypt.hash(password, 10);
      await db.query(
        `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role`,
        [email, hash, name, role],
      );
    },
  };
}
