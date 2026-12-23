/**
 * Commentary line bank: AI-written lines for every ball on a tiny quota.
 *
 * The match bowls about 34,500 balls a day; free AI plans allow far fewer
 * calls. So the model writes many lines per kind of ball in ONE call, with
 * placeholders instead of facts:
 *
 *   "{batter} launches {bowler} into the crowd!"
 *
 * The server fills the placeholders from the ball itself. That makes the lines
 * grounded by construction: the model never sees a score and never gets to
 * write one. isSafeLine() drops any line that states something the ball data
 * cannot back up (a number, a fielding position, "his first", "again").
 *
 * Lines are stored in the database, so a restart costs no calls. They are
 * refreshed twice a day, and only while somebody is watching.
 */
import { log } from '../logger.js';

const HOUR = 60 * 60 * 1000;
const REFRESH_MS = 12 * HOUR;
const LINES_PER_KIND = 10;
const MIN_LINES = 3;

const KINDS = {
  dot: 'no run scored',
  one: 'the batter takes a single',
  two: 'the batter runs two',
  four: 'the batter hits a four',
  six: 'the batter hits a six',
  wide: 'the bowler bowls a wide',
  noball: 'the bowler bowls a no-ball',
  bowled: 'wicket: the batter is bowled',
  caught: 'wicket: the batter is caught',
  lbw: 'wicket: the batter is out lbw',
  run_out: 'wicket: the batter is run out',
  stumped: 'wicket: the batter is stumped',
};

/** Which kind of line fits a ball, or null when only the template does. */
export function kindOf(ball) {
  if (ball.isWicket) {
    const kind = String(ball.wicketKind).replace(' ', '_');
    return KINDS[kind] ? kind : null;
  }
  if (ball.extraType === 'wide') return 'wide';
  if (ball.extraType === 'noball') return ball.batRuns ? null : 'noball';
  if (ball.extraType) return null;
  return { 0: 'dot', 1: 'one', 2: 'two', 4: 'four', 6: 'six' }[ball.batRuns] ?? null;
}

const NUMBER_WORDS =
  /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|century|single|double|triple|brace|couple|pair|half-century)\b/gi;
const OWN_WORDS = { one: ['one', 'single'], two: ['two', 'couple', 'pair', 'double', 'brace'], four: ['four'], six: ['six'] };
// Claims about history or the match situation: one ball cannot prove them.
const HISTORY =
  /\b(first|second|third|fourth|fifth|last|final|another|again|back-to-back|consecutive|in a row|hat-?trick|milestone|maiden|partnership|target|chase|win|wins|winning|match|innings|season|career|record|yet|still|finally|early|late)\b/i;
// Fielding positions and people: not in the ball data.
const FIELD =
  /\b(mid-?wicket|covers?|extra cover|slips?|gully|point|long-?on|long-?off|mid-?on|mid-?off|third man|fine leg|square leg|keeper|fielder|captain|umpire|deep|cow corner)\b/i;

export function isSafeLine(kind, line) {
  if (typeof line !== 'string' || line.length < 15 || line.length > 140) return false;
  if (/\d|["“”#\n]/.test(line)) return false;
  const placeholders = line.match(/\{[^}]*\}/g) ?? [];
  if (!placeholders.length || placeholders.some((p) => p !== '{batter}' && p !== '{bowler}')) return false;
  if (/[{}]/.test(line.replace(/\{(batter|bowler)\}/g, ''))) return false;
  const own = OWN_WORDS[kind] ?? [];
  if ((line.match(NUMBER_WORDS) ?? []).some((w) => !own.includes(w.toLowerCase()))) return false;
  return !HISTORY.test(line) && !FIELD.test(line);
}

const SYSTEM_PROMPT = `You write lively T20 cricket commentary lines that will be reused for many different balls.
Reply with JSON only: an object with the given keys, each an array of ${LINES_PER_KIND} different lines.
Rules for every line:
- One sentence or two short ones, 5 to 16 words.
- Refer to players only as {batter} and {bowler}, written exactly like that. Use at least one of them.
- No digits and no other numbers in words.
- Describe only that one ball. Say nothing about the score, earlier balls, the match situation, fielders or fielding positions.
- No quotation marks, hashtags or emojis.`;

export function createLineBank({ db, llm }) {
  let lines = new Map(); // kind -> shuffled lines
  let writtenAt = 0;
  let loaded = null;
  let refreshing = false;
  let failures = 0;
  let retryAt = 0;
  const cursor = new Map();

  async function load() {
    const { rows } = await db.query(`SELECT kind, text, created_at FROM commentary_lines ORDER BY random()`);
    lines = new Map();
    for (const r of rows) {
      if (!lines.has(r.kind)) lines.set(r.kind, []);
      lines.get(r.kind).push(r.text);
      writtenAt = Math.max(writtenAt, new Date(r.created_at).getTime());
    }
  }

  /** Ask the model for a fresh set and keep only the safe lines. */
  async function refresh() {
    const raw = await llm.complete({
      purpose: 'lines',
      system: SYSTEM_PROMPT,
      user: JSON.stringify(KINDS),
      maxTokens: 3500,
      temperature: 0.9,
      json: true,
      timeout: 30_000,
    });
    if (!raw) return false;
    let parsed;
    try {
      parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    } catch {
      return false;
    }
    const fresh = Object.keys(KINDS)
      .map((kind) => [kind, [...new Set((Array.isArray(parsed[kind]) ? parsed[kind] : []).filter((l) => isSafeLine(kind, l)))]])
      .filter(([, list]) => list.length >= MIN_LINES);
    if (!fresh.length) return false;
    await db.tx(async (q) => {
      for (const [kind, list] of fresh) {
        await q.query(`DELETE FROM commentary_lines WHERE kind = $1`, [kind]);
        for (const text of list) await q.query(`INSERT INTO commentary_lines (kind, text) VALUES ($1, $2)`, [kind, text]);
      }
    });
    await load();
    log.info('commentary lines refreshed', { kinds: fresh.length, lines: fresh.reduce((n, [, l]) => n + l.length, 0) });
    return true;
  }

  return {
    /** An AI-written line for this ball, or null when there is none. */
    async lineFor(ball) {
      loaded ??= load().catch((err) => {
        loaded = null;
        log.warn('could not load commentary lines', { err: err.message });
      });
      await loaded;
      const list = lines.get(kindOf(ball));
      if (!list?.length) return null;
      const kind = kindOf(ball);
      const i = cursor.get(kind) ?? 0;
      cursor.set(kind, i + 1);
      const text = list[i % list.length]
        .replaceAll('{batter}', (ball.isWicket && ball.dismissed) || ball.batter)
        .replaceAll('{bowler}', ball.bowler);
      return ball.isWicket ? `${text} ${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets}.` : text;
    },

    /** Refresh in the background when due. Never throws. */
    async maybeRefresh(watched) {
      const now = Date.now();
      const due = !lines.size || (watched && now - writtenAt > REFRESH_MS);
      if (!llm.enabled || refreshing || !due || now < retryAt) return;
      refreshing = true;
      let ok = false;
      try {
        ok = await refresh();
      } catch (err) {
        log.warn('commentary line refresh failed', { err: err.message });
      } finally {
        refreshing = false;
        failures = ok ? 0 : failures + 1;
        retryAt = ok ? 0 : Date.now() + Math.min(3 * HOUR, 10 * 60_000 * 2 ** (failures - 1));
      }
    },
  };
}
