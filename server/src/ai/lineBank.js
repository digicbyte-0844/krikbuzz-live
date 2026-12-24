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
  /\b(first|(?<!for the )second|third|fourth|fifth|last|final|another|again|back-to-back|consecutive|in a row|hat-?trick|milestone|maiden|partnership|target|chase|win|wins|winning|match|innings|season|career|record|yet|still|finally|early|late|pressure|momentum|run (?:count|rate)|flow|resets?|relax(?:es|ed)?)\b/i;
// Fielding positions and people: not in the ball data.
const FIELD =
  /\b(mid-?wicket|covers?|extra cover|slips?|gully|point|long-?on|long-?off|mid-?on|mid-?off|third man|fine leg|square leg|keeper|fielder|captain|umpire|deep|cow corner)\b/i;

// Shot types, lines and body parts: the data says what happened, not how.
const DETAIL =
  /\b(leg|outside|edge[sd]?|gloves?|hands?|pads?|drives?|drove|pulls?|hooks?|cuts?|sweeps?|scoops?|flicks?|glances?|yorker|bouncer|full toss|googly|spin(?:s|ner)?|pace|seam|straight|wall|deliver(?:s|ed) an? (?:single|two|four|six))\b/i;
// A catch needs a catcher, and the data does not name one.
const CATCHER = /\b(?:caught|taken|held|catch|snapped up|grabbed|stumped) by\b/i;

// Nor may the bowler be said to have taken it.
const BOWLER_CATCH = /\b(?:grabs?|claims?|secures?|takes?|pulls? off|holds?|completes?|makes?)\b[^.!]*\bcatch\b|\bcatches\b/i;

// A ball that clears the rope is a six, so a four may not say so.
const OVER_THE_ROPE = /\b(clears?|cleared|over the|launch(?:es|ed)?|into the (?:crowd|stands?)|skyward|high|soar\w*|sail\w*)\b/i;

// The keeper removes the bails; the bowler only draws the batter out.
const BOWLER_STUMPS = /(?<!\bby )\{bowler\}[^.!?]*\b(stump\w*|bails?|dismiss\w*)/i;

/** Does a line about this kind of ball claim something the ball data does not say? */
function inventsDetail(kind, text) {
  if (DETAIL.test(text) || FIELD.test(text) || CATCHER.test(text)) return true;
  if (/\b(dead ball|free hit|empty|blank|spell)\b/i.test(text)) return true; // wrong in cricket, or odd English
  if (kind === 'four' && OVER_THE_ROPE.test(text)) return true;
  if (kind === 'stumped' && BOWLER_STUMPS.test(text)) return true;
  if (kind === 'bowled' && /\{bowler\} (?:whacks|cracks|smashes|hits it)\b/i.test(text)) return true; // batting words
  if (kind === 'caught' && BOWLER_CATCH.test(text)) return true;
  if (kind !== 'bowled' && kind !== 'stumped' && /\b(stumps?|bails?|timber|castled)\b/i.test(text)) return true;
  if (kind !== 'caught' && /\b(caught|catch|catches)\b/i.test(text)) return true;
  if (kind === 'stumped' && /\bstumps\b/i.test(text)) return true; // the bowler does not stump anyone
  return kind !== 'noball' && /\boversteps?\b/i.test(text);
}

/** Bank lines often come without a full stop. */
export const endSentence = (line) => (/[.!?]$/.test(line) ? line : `${line}.`);

export function isSafeLine(kind, line) {
  if (typeof line !== 'string' || line.length < 15 || line.length > 140) return false;
  if (/\d|["“”#\n]/.test(line)) return false;
  const placeholders = line.match(/\{[^}]*\}/g) ?? [];
  if (!placeholders.length || placeholders.some((p) => p !== '{batter}' && p !== '{bowler}')) return false;
  if (/[{}]/.test(line.replace(/\{(batter|bowler)\}/g, ''))) return false;
  const own = OWN_WORDS[kind] ?? [];
  if ((line.match(NUMBER_WORDS) ?? []).some((w) => !own.includes(w.toLowerCase()))) return false;
  if (kind === 'run_out' && /\{bowler\}|\b(runs|ran) out\b/i.test(line)) return false; // a run-out is not the bowler's wicket
  return !HISTORY.test(line) && !inventsDetail(kind, line);
}

const SYSTEM_PROMPT = `You write lively T20 cricket commentary lines that will be reused for many different balls.
Reply with one JSON object and nothing else: an object with the given keys, each an array of ${LINES_PER_KIND} different lines.
Rules for every line:
- One full, natural sentence or two short ones, 6 to 16 words, the way a TV commentator talks. Vary the openings and the rhythm.
- Refer to players only as {batter} and {bowler}, written exactly like that. Use at least one of them.
- No digits and no other numbers in words.
- You know only the result given for that key. Never add how it happened: no shot names, no direction or length, no edges, gloves, pads, fielders or fielding positions.
- Say nothing about the score, earlier balls or the match situation.
- A catch: never say who took it. Lbw: the ball does not hit the stumps. A run-out: do not mention {bowler}.
- A four reaches the rope along the ground: it never clears it or lands in the crowd. A stumping is done by the keeper, never by {bowler}.
- It must sound right to a cricket fan. Avoid odd phrases such as "gets nothing from the delivery", "is left empty" or "cannot break through".
- Do not start more than three lines of a list with the same word.
- No quotation marks, hashtags or emojis.
- Complete, spoken sentences. Never a clipped tail such as "a single secured" or "six confirmed".
Examples of the style (write new ones, do not copy):
dot: "{bowler} gives {batter} absolutely nothing there."
one: "{batter} is happy to take the run and get off strike."
two: "Good running from {batter}, and they are back for the second."
four: "{batter} finds the gap and {bowler} can only watch it race away!"
six: "Up, up and gone! {batter} sends {bowler} into the crowd."
wide: "{bowler} loses control and the umpire stretches out both arms."
noball: "{bowler} has overstepped, and that is a costly mistake."
bowled: "Through the gate! {bowler} hits the stumps and {batter} is on the way back."
caught: "In the air... and taken! {bowler} gets rid of {batter}."
lbw: "Huge appeal, and up goes the finger! {bowler} traps {batter} lbw."
run_out: "Chaos between the wickets, and {batter} is run out!"
stumped: "{batter} is lured down the track by {bowler} and stumped!"`;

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
      if (!isSafeLine(r.kind, r.text)) continue; // written before a rule was added
      if (!lines.has(r.kind)) lines.set(r.kind, []);
      lines.get(r.kind).push(r.text);
      writtenAt = Math.max(writtenAt, new Date(r.created_at).getTime());
    }
  }

  /** Read the saved lines once. False when the database could not be read. */
  function ensureLoaded() {
    loaded ??= load().then(
      () => true,
      (err) => {
        loaded = null;
        log.warn('could not load commentary lines', { err: err.message });
        return false;
      },
    );
    return loaded;
  }

  /**
   * Ask the model for a fresh set and keep only the safe lines. Half the kinds
   * per call: asked for all of them at once, the model often returns broken JSON.
   */
  async function refresh() {
    const kinds = Object.keys(KINDS);
    const half = Math.ceil(kinds.length / 2);
    if (!(await refreshKinds(kinds.slice(0, half)))) return false; // the AI is down: save the second call
    await refreshKinds(kinds.slice(half));
    return true;
  }

  async function refreshKinds(kinds) {
    const raw = await llm.complete({
      purpose: 'lines',
      writer: true,
      system: SYSTEM_PROMPT,
      user: JSON.stringify(Object.fromEntries(kinds.map((k) => [k, KINDS[k]]))),
      maxTokens: 2300,
      temperature: 0.9,
      json: true,
      timeout: 30_000,
    });
    if (!raw) return false;
    let parsed;
    try {
      parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1).replaceAll('\u2011', '-'));
    } catch {
      return false;
    }
    const fresh = kinds
      .map((kind) => [kind, [...new Set([parsed[kind] ?? []].flat(3).filter((l) => isSafeLine(kind, l)))]])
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
      await ensureLoaded();
      const list = lines.get(kindOf(ball));
      if (!list?.length) return null;
      const kind = kindOf(ball);
      const i = cursor.get(kind) ?? 0;
      cursor.set(kind, i + 1);
      const text = list[i % list.length]
        .replaceAll('{batter}', (ball.isWicket && ball.dismissed) || ball.batter)
        .replaceAll('{bowler}', ball.bowler);
      return ball.isWicket ? `${endSentence(text)} ${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets}.` : endSentence(text);
    },

    /** Refresh in the background when due. Never throws. */
    async maybeRefresh(watched) {
      if (!llm.enabled || !(await ensureLoaded())) return; // after a restart, reuse the saved lines
      const now = Date.now();
      const due = !lines.size || (watched && now - writtenAt > REFRESH_MS);
      if (refreshing || !due || now < retryAt) return;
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
