/**
 * Over predictions.
 *
 * Three guarantees, each enforced by the database rather than by "check then
 * insert" code that could race:
 *
 * 1. One prediction per fan per over: UNIQUE(match_id, user_id, innings, over_no).
 *    A second request (even a concurrent one) fails with 23505 -> HTTP 409.
 *
 * 2. Locked when the over starts: the insert runs in a transaction that first
 *    takes a SHARE lock on the match row. The simulator takes an UPDATE lock
 *    on the same row before it inserts a ball, so "is the over still open?"
 *    and "insert the prediction" happen atomically with respect to the first
 *    ball of that over. Predictions do not block each other (share locks are
 *    compatible); they only wait for an in-flight ball insert, a few ms.
 *
 * 3. Scored exactly once: scoring runs inside the same transaction as the ball
 *    that ends the over and only touches rows with status = 'pending'.
 */
import { BUCKETS, bucketForRuns, endsInnings, gameOfInnings, isOverOpen, nextOpenOver, pointsFor } from '../../../shared/cricket.js';
import { UNIQUE_VIOLATION } from '../db/index.js';
import { conflict, notFound } from '../http/errors.js';

/**
 * The demo match loops, so `innings` is a global counter (game N = innings
 * 2N-1 and 2N), which is what every ball message carries. A client that sends
 * 1 or 2 (innings within the game, as a scorecard shows it) means the current
 * game: map it to the global number instead of rejecting it as long closed.
 */
export function resolveInnings(lastBall, innings) {
  if (!lastBall || innings > 2) return innings;
  const current = endsInnings(lastBall) ? lastBall.innings + 1 : lastBall.innings;
  const game = gameOfInnings(current);
  return game > 1 ? 2 * (game - 1) + innings : innings;
}

function toPrediction(row) {
  return {
    id: row.id,
    matchId: row.match_id,
    innings: row.innings,
    over: row.over_no,
    bucket: row.bucket,
    status: row.status,
    points: row.points,
    actualRuns: row.actual_runs,
    createdAt: row.created_at,
  };
}

export function createPredictionService(db, balls) {
  return {
    async create({ matchId, userId, innings, over, bucket }) {
      try {
        return await db.tx(async (q) => {
          const { rows } = await q.query(`SELECT overs_per_innings FROM matches WHERE id = $1 FOR SHARE`, [matchId]);
          if (!rows[0]) throw notFound(`Match '${matchId}' not found`);
          const overs = rows[0].overs_per_innings;

          const last = await balls.last(matchId, q);
          innings = resolveInnings(last, innings);
          if (!isOverOpen(last, innings, over, overs)) {
            const err = conflict('PREDICTION_LOCKED', `Predictions for innings ${innings}, over ${over} are closed`);
            err.details = { nextOpen: nextOpenOver(last, overs) };
            throw err;
          }

          const inserted = await q.query(
            `INSERT INTO predictions (match_id, user_id, innings, over_no, bucket)
             VALUES ($1, $2, $3, $4, $5) RETURNING *`,
            [matchId, userId, innings, over, bucket],
          );
          return toPrediction(inserted.rows[0]);
        });
      } catch (err) {
        if (err.code === UNIQUE_VIOLATION) {
          throw conflict('ALREADY_PREDICTED', `You already predicted innings ${innings}, over ${over}`);
        }
        throw err;
      }
    },

    /** Score every pending prediction for an over. Runs inside the simulator's transaction. */
    async scoreOver(q, matchId, innings, over) {
      const { rows } = await q.query(
        `SELECT COALESCE(SUM(bat_runs + extras), 0)::int AS runs
           FROM balls WHERE match_id = $1 AND innings = $2 AND over_no = $3`,
        [matchId, innings, over],
      );
      const runs = rows[0].runs;
      const pts = Object.fromEntries(BUCKETS.map((b) => [b, pointsFor(b, runs)]));
      const { rows: scored } = await q.query(
        `UPDATE predictions
            SET status = 'scored', actual_runs = $4, scored_at = now(),
                points = CASE bucket WHEN '0-5' THEN $5::int WHEN '6-10' THEN $6::int ELSE $7::int END
          WHERE match_id = $1 AND innings = $2 AND over_no = $3 AND status = 'pending'
          RETURNING id`,
        [matchId, innings, over, runs, pts['0-5'], pts['6-10'], pts['11+']],
      );
      return { innings, over, runs, bucket: bucketForRuns(runs), points: pts, scored: scored.length };
    },

    /** An innings ended early: overs that were never bowled score nothing. */
    async voidUnbowled(q, matchId, innings) {
      await q.query(
        `UPDATE predictions SET status = 'void', points = 0, scored_at = now()
          WHERE match_id = $1 AND innings = $2 AND status = 'pending'`,
        [matchId, innings],
      );
    },

    async leaderboard(matchId, limit = 20) {
      const { rows } = await db.query(
        `SELECT u.id AS user_id, u.name,
                COALESCE(SUM(p.points), 0)::int AS points,
                COUNT(*) FILTER (WHERE p.points = 10)::int AS exact,
                COUNT(*) FILTER (WHERE p.status = 'scored')::int AS played
           FROM predictions p JOIN users u ON u.id = p.user_id
          WHERE p.match_id = $1 AND p.status <> 'pending'
          GROUP BY u.id, u.name
          ORDER BY points DESC, exact DESC, played ASC, u.name ASC
          LIMIT $2`,
        [matchId, limit],
      );
      return rows.map((r, i) => ({
        rank: i + 1,
        userId: r.user_id,
        name: r.name,
        points: r.points,
        exact: r.exact,
        played: r.played,
      }));
    },

    async mine(matchId, userId, limit = 30) {
      const { rows } = await db.query(
        `SELECT * FROM predictions WHERE match_id = $1 AND user_id = $2 ORDER BY innings DESC, over_no DESC LIMIT $3`,
        [matchId, userId, limit],
      );
      return rows.map(toPrediction);
    },
  };
}
