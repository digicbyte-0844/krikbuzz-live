/**
 * Ball repository: the only place that knows how a delivery is stored.
 * `toBallMessage` defines the wire format sent over REST and WebSocket.
 */
import { formatOvers, runRate } from '../../../shared/cricket.js';

export function toBallMessage(row) {
  return {
    type: 'ball',
    matchId: row.match_id,
    seq: row.seq,
    game: row.game,
    innings: row.innings,
    over: row.over_no,
    ballInOver: row.ball_in_over,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    batRuns: row.bat_runs,
    extras: row.extras,
    extraType: row.extra_type,
    runs: row.bat_runs + row.extras,
    isLegal: row.is_legal,
    isWicket: row.is_wicket,
    wicketKind: row.wicket_kind,
    dismissed: row.dismissed,
    event: row.event,
    result: row.result,
    target: row.target,
    nextStriker: row.next_striker,
    nextNonStriker: row.next_non_striker,
    score: {
      runs: row.total_runs,
      wickets: row.total_wickets,
      legalBalls: row.legal_balls,
      overs: formatOvers(row.legal_balls),
      runRate: runRate(row.total_runs, row.legal_balls),
    },
    commentary: row.commentary,
    commentarySource: row.commentary_source,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

export const MAX_BALLS_PAGE = 2000;
/** What a fan who has seen nothing (since=0) gets: about 20 minutes, 8 games. */
export const RECENT_BALLS = 500;

export function createBallService(db) {
  return {
    /** Insert one delivery inside the simulator's transaction. */
    async insert(q, matchId, seq, d) {
      const { rows } = await q.query(
        `INSERT INTO balls (
           match_id, seq, game, innings, over_no, ball_in_over, batting_team, bowling_team,
           batter, non_striker, bowler, bat_runs, extras, extra_type, is_legal, is_wicket,
           wicket_kind, dismissed, event, result, target, next_striker, next_non_striker,
           total_runs, total_wickets, legal_balls)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
         RETURNING *`,
        [
          matchId, seq, d.game, d.innings, d.over, d.ballInOver, d.battingTeam, d.bowlingTeam,
          d.batter, d.nonStriker, d.bowler, d.batRuns, d.extras, d.extraType, d.isLegal, d.isWicket,
          d.wicketKind, d.dismissed, d.event, d.result, d.target, d.nextStriker, d.nextNonStriker,
          d.score.runs, d.score.wickets, d.score.legalBalls,
        ],
      );
      return toBallMessage(rows[0]);
    },

    /** Every ball after `since`, in order, one page at a time. */
    async since(matchId, since, limit = MAX_BALLS_PAGE) {
      const { rows } = await db.query(
        `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3`,
        [matchId, since, Math.min(limit, MAX_BALLS_PAGE)],
      );
      return rows.map(toBallMessage);
    },

    /**
     * The latest balls, in order. The match never ends, so "everything since
     * ball 0" would soon be hundreds of thousands of balls.
     */
    async recent(matchId) {
      const { rows } = await db.query(
        `SELECT * FROM (SELECT * FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT $2) latest ORDER BY seq`,
        [matchId, RECENT_BALLS],
      );
      return rows.map(toBallMessage);
    },

    async ofGame(matchId, game) {
      const { rows } = await db.query(`SELECT * FROM balls WHERE match_id = $1 AND game = $2 ORDER BY seq`, [
        matchId,
        game,
      ]);
      return rows.map(toBallMessage);
    },

    async ofInnings(matchId, innings) {
      const { rows } = await db.query(`SELECT * FROM balls WHERE match_id = $1 AND innings = $2 ORDER BY seq`, [
        matchId,
        innings,
      ]);
      return rows.map(toBallMessage);
    },

    async last(matchId, q = db) {
      const { rows } = await q.query(`SELECT * FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1`, [matchId]);
      return rows[0] ? toBallMessage(rows[0]) : null;
    },

    async setCommentary(matchId, seq, text, source) {
      await db.query(`UPDATE balls SET commentary = $3, commentary_source = $4 WHERE match_id = $1 AND seq = $2`, [
        matchId,
        seq,
        text,
        source,
      ]);
    },
  };
}
