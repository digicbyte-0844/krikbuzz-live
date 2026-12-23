/**
 * Matches and the match summary used to load the app.
 *
 * The summary (all balls of the current game + what to predict next) is the
 * most-read endpoint: every fan hits it on page load. It is cached per process
 * and dropped the moment a new ball arrives, so it is never stale by more
 * than one ball and the database sees at most one summary query per ball per
 * instance, however many fans load the page.
 */
import { DEMO_TEAMS, initialState } from '../simulator/engine.js';
import { liveSituation, nextOpenOver } from '../../../shared/cricket.js';
import { notFound } from '../http/errors.js';

export const DEMO_MATCH_ID = 'demo';

function toMatch(row) {
  return {
    id: row.id,
    title: row.title,
    teams: { a: row.team_a, b: row.team_b },
    oversPerInnings: row.overs_per_innings,
    status: row.status,
  };
}

export function createMatchService(db, balls) {
  const cache = new Map(); // matchId -> Promise<summary>

  const service = {
    async ensureDemo(oversPerInnings) {
      await db.query(
        `INSERT INTO matches (id, title, team_a, team_b, overs_per_innings, status, sim_state)
         VALUES ($1, $2, $3, $4, $5, 'live', $6)
         ON CONFLICT (id) DO NOTHING`,
        [
          DEMO_MATCH_ID,
          `${DEMO_TEAMS.A.name} vs ${DEMO_TEAMS.B.name}`,
          DEMO_TEAMS.A.name,
          DEMO_TEAMS.B.name,
          oversPerInnings,
          JSON.stringify(initialState(oversPerInnings)),
        ],
      );
    },

    async list() {
      const { rows } = await db.query(
        `SELECT m.*, b.seq AS last_seq, b.total_runs, b.total_wickets, b.legal_balls, b.batting_team, b.innings
           FROM matches m
           LEFT JOIN LATERAL (
             SELECT * FROM balls WHERE balls.match_id = m.id ORDER BY seq DESC LIMIT 1
           ) b ON true
          ORDER BY m.created_at`,
      );
      return rows.map((row) => ({
        ...toMatch(row),
        lastSeq: row.last_seq ?? 0,
        latest: row.last_seq
          ? {
              innings: row.innings,
              battingTeam: row.batting_team,
              runs: row.total_runs,
              wickets: row.total_wickets,
              legalBalls: row.legal_balls,
            }
          : null,
      }));
    },

    async get(id, q = db) {
      const { rows } = await q.query(`SELECT * FROM matches WHERE id = $1`, [id]);
      if (!rows[0]) throw notFound(`Match '${id}' not found`);
      return toMatch(rows[0]);
    },

    async exists(id) {
      const { rows } = await db.query(`SELECT 1 FROM matches WHERE id = $1`, [id]);
      return rows.length > 0;
    },

    async summary(id) {
      if (!cache.has(id)) {
        const p = service.buildSummary(id).catch((err) => {
          cache.delete(id);
          throw err;
        });
        cache.set(id, p);
      }
      return cache.get(id);
    },

    async buildSummary(id) {
      const match = await service.get(id);
      const last = await balls.last(id);
      // The game of the latest ball. Right after a game ends this is still the
      // finished game, so fans see the result until the next game's first ball.
      const shownGame = last ? last.game : 1;
      const gameBalls = last ? await balls.ofGame(id, shownGame) : [];
      const { rows: summaries } = await db.query(
        `SELECT innings, summary FROM innings_summaries WHERE match_id = $1 AND innings IN ($2, $3)`,
        [id, shownGame * 2 - 1, shownGame * 2],
      );
      return {
        match,
        lastSeq: last?.seq ?? 0,
        game: shownGame,
        balls: gameBalls,
        situation: liveSituation(last, match.oversPerInnings),
        nextPrediction: nextOpenOver(last, match.oversPerInnings),
        inningsSummaries: summaries.map((s) => ({ innings: s.innings, ...s.summary })),
      };
    },

    invalidate(id) {
      cache.delete(id);
    },
  };
  return service;
}
