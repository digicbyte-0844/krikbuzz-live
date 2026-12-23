/** Fan chat storage. Only messages that passed moderation are ever stored. */

export function toChatMessage(row) {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    userName: row.user_name,
    text: row.text,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

export function createChatService(db) {
  return {
    async add({ matchId, user, text }) {
      const { rows } = await db.query(
        `INSERT INTO chat_messages (match_id, user_id, user_name, text) VALUES ($1, $2, $3, $4) RETURNING *`,
        [matchId, user.id, user.name, text],
      );
      return toChatMessage(rows[0]);
    },

    async recent(matchId, limit = 50) {
      const { rows } = await db.query(
        `SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY id DESC LIMIT $2`,
        [matchId, limit],
      );
      return rows.reverse().map(toChatMessage);
    },
  };
}
