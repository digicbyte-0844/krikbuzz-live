/**
 * Chat moderation in two layers:
 *
 * 1. Keyword filter (instant, free, works offline). Normalises the text first,
 *    so "f.u.c.k", "fuuuck" and "1d10t" are caught, and covers common English
 *    and Hindi/Telugu-transliterated abuse that generic filters miss.
 * 2. LLM classifier for what keywords cannot see (insults without swear
 *    words, threats, harassment, scams). It has a short timeout; if it fails,
 *    the message is judged on layer 1 alone so chat never stalls.
 *
 * A blocked message is never stored or broadcast; the API answers 422.
 */

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

// Matched against single words.
const BLOCKED_WORDS = [
  'idiot', 'moron', 'retard', 'bastard', 'bitch', 'fuck', 'fucker', 'fucking', 'shit', 'asshole', 'dickhead',
  'cunt', 'slut', 'whore', 'motherfucker', 'wanker', 'scumbag', 'stfu',
  'chutiya', 'chutia', 'madarchod', 'behenchod', 'bhenchod', 'bhosdike', 'bhosdi', 'gandu', 'randi', 'harami',
  'kamina', 'lavde', 'lauda', 'lodu', 'lund', 'mc', 'bc', 'mkc', 'bkl', 'dengey', 'lanja', 'pooku', 'kojja',
];
// Matched anywhere in the text with spaces and punctuation removed.
const BLOCKED_STEMS = ['fuck', 'madarchod', 'behenchod', 'bhenchod', 'bhosd', 'chutiy'];
// Phrases that are threats or harassment even with clean words.
const BLOCKED_PHRASES = [/\bkill (you|u|him|her|them)\b/, /\bi will (find|hurt|beat) (you|u)\b/, /\bgo die\b/, /\bkys\b/];

/** Collapse runs of the same letter ("fuuuck" -> "fuck") */
const squeeze = (s) => s.replace(/(.)\1+/g, '$1');

export function normalise(text) {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[013457@$!]/g, (c) => LEET[c] ?? c);
}

const WORD_SET = new Set(BLOCKED_WORDS.flatMap((w) => [w, squeeze(w)]));

export function keywordCheck(text) {
  const norm = normalise(text);
  const words = norm.split(/[^a-z]+/).filter(Boolean);
  for (const w of words) {
    if (WORD_SET.has(w) || WORD_SET.has(squeeze(w))) return { allowed: false, reason: 'abusive language' };
  }
  // "f u c k" or "f.u.c.k": join everything and look for strong stems.
  const compact = squeeze(norm.replace(/[^a-z]/g, ''));
  if (BLOCKED_STEMS.some((stem) => compact.includes(squeeze(stem)))) return { allowed: false, reason: 'abusive language' };
  const spaced = norm.replace(/\s+/g, ' ');
  if (BLOCKED_PHRASES.some((re) => re.test(spaced))) return { allowed: false, reason: 'threatening language' };
  return { allowed: true };
}

const SYSTEM_PROMPT = `You moderate a family-friendly live cricket fan chat.
Block: abuse or insults aimed at people, hate speech, harassment, threats, sexual content, spam or scam links, sharing personal data.
Allow: excitement, banter, and criticism of how a team or player is playing, as long as it is not abusive.
Reply with JSON only: {"allowed": true or false, "reason": "<3-6 words>"}`;

export function createModerator(llm) {
  return {
    async check(text) {
      const kw = keywordCheck(text);
      if (!kw.allowed) return { ...kw, source: 'keywords' };

      const raw = await llm.complete({ purpose: 'moderation', system: SYSTEM_PROMPT, user: text, maxTokens: 40, temperature: 0, json: true });
      if (raw) {
        try {
          const verdict = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
          if (verdict.allowed === false) {
            return { allowed: false, reason: String(verdict.reason || 'not allowed').slice(0, 60), source: 'ai' };
          }
          return { allowed: true, source: 'ai' };
        } catch {
          /* unparseable verdict: fall through to the keyword result */
        }
      }
      return { allowed: true, source: 'keywords' };
    },
  };
}
