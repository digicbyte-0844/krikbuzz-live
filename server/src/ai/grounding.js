/**
 * Number grounding: the guardrail that stops the AI from inventing stats.
 *
 * Prompts tell the model to use only the facts we give it, but a prompt is a
 * request, not a guarantee. So after every generation we extract every number
 * the model wrote and check that each one appears in the facts (or in the
 * user's own question). If any number is unknown, the output is thrown away
 * and a deterministic answer built directly from the data is used instead.
 *
 * This is deliberately strict: "Mehta has 34" passes only if 34 is a real
 * value in the facts. It cannot verify that 34 is attached to the right
 * player; the rule-based fallback and the low temperature cover that.
 */

const NUMBER_RE = /\d+(?:\.\d+)?/g;

function addNumber(set, n) {
  if (!Number.isFinite(n)) return;
  set.add(String(n));
  if (!Number.isInteger(n)) {
    set.add(n.toFixed(1));
    set.add(n.toFixed(2));
  }
}

/** Every number found anywhere in a facts object (values and numeric text). */
export function collectNumbers(value, set = new Set()) {
  if (value === null || value === undefined) return set;
  if (typeof value === 'number') addNumber(set, value);
  else if (typeof value === 'string') {
    for (const m of value.match(NUMBER_RE) ?? []) {
      set.add(m);
      addNumber(set, Number(m));
    }
  } else if (Array.isArray(value)) for (const v of value) collectNumbers(v, set);
  else if (typeof value === 'object') for (const v of Object.values(value)) collectNumbers(v, set);
  return set;
}

export function numbersIn(text) {
  return text.match(NUMBER_RE) ?? [];
}

/**
 * @returns {{ ok: boolean, unknown: string[] }}
 */
export function checkGrounded(text, facts, extraText = '') {
  const allowed = collectNumbers(facts);
  collectNumbers(extraText, allowed);
  const unknown = numbersIn(text).filter((n) => !allowed.has(n) && !allowed.has(String(Number(n))));
  return { ok: unknown.length === 0, unknown };
}
