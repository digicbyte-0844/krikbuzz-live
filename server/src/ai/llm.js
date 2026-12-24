/**
 * Minimal client for OpenAI-compatible chat completions APIs (Groq, Gemini's
 * OpenAI endpoint, OpenRouter, a local Ollama...). Plain fetch, no SDK.
 *
 * It never throws and never hangs. A `null` result tells the caller to use its
 * deterministic fallback, so the product keeps working when the AI provider is
 * slow, down or out of quota. Three things protect a small free quota:
 *
 * - Daily caps per purpose, shared by all instances, so busy chat moderation
 *   cannot use up the calls that "Ask the match" needs.
 *   Calls the match triggers by itself are also spread over the hours.
 * - A list of routes (provider + model), tried in order. Quotas are often per
 *   model, so the next route can still answer when the first one is used up.
 *   Commentary asks for `writer`, the model that writes best, to go first.
 * - A circuit breaker per route that skips it for a while after an error.
 */
import { log } from '../logger.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** How the daily call allowance is shared out. */
const SHARES = { ask: 0.35, moderation: 0.3, summary: 0.15, commentary: 0.15, lines: 0.05 };

/** The match itself triggers these all day, so one long visit may not use up the day. */
const PACED = new Set(['summary', 'commentary']);

/** Models that think before answering need room for it, and should think little. */
const isReasoningModel = (model) => /gpt-oss|gemini/i.test(model);

export function createLlm({ routes = [], writerModel = '', timeoutMs = 4000, dailyCalls = 200 }, limiter = null) {
  const stats = { calls: 0, ok: 0, failed: 0, skipped: 0 };
  const chain = routes.map((r) => ({ ...r, openUntil: 0 }));

  async function withinCap(purpose) {
    if (!limiter) return true;
    const cap = Math.max(1, Math.floor(dailyCalls * (SHARES[purpose] ?? 0.05)));
    try {
      if (PACED.has(purpose) && !(await limiter.hit(`llm:${purpose}:hour`, Math.ceil(cap / 5), HOUR_MS)).allowed) return false;
      return (await limiter.hit(`llm:${purpose}`, cap, DAY_MS)).allowed;
    } catch {
      return false; // cannot count the call, so do not spend it
    }
  }

  /** One attempt on one route. Returns the text, or null after opening the breaker. */
  async function attempt(route, { system, user, maxTokens, temperature, json, timeout }) {
    const reasoning = isReasoningModel(route.model);
    stats.calls += 1;
    try {
      const res = await fetch(`${route.baseUrl}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(timeout),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${route.apiKey}` },
        body: JSON.stringify({
          model: route.model,
          temperature,
          max_tokens: maxTokens + (reasoning ? 500 : 0),
          ...(reasoning ? { reasoning_effort: 'low' } : {}),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          ...(json ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
      if (!res.ok) {
        const retryAfterMs = (Number(res.headers.get('retry-after')) || 0) * 1000;
        // Wrong key or a retired model will not fix itself in seconds.
        const pause = [401, 403, 404].includes(res.status) ? 10 * 60_000 : res.status === 400 ? 0 : 15_000;
        route.openUntil = Date.now() + Math.max(retryAfterMs, pause);
        stats.failed += 1;
        const code = (await res.json().catch(() => null))?.error?.code;
        log.warn('llm http error', { model: route.model, status: res.status, code });
        return null;
      }
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content?.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      if (!text) {
        stats.failed += 1;
        return null;
      }
      stats.ok += 1;
      return text;
    } catch (err) {
      stats.failed += 1;
      route.openUntil = Date.now() + 5_000;
      log.warn('llm call failed', { model: route.model, err: err.name === 'TimeoutError' ? 'timeout' : err.message });
      return null;
    }
  }

  async function complete({ purpose, system, user, maxTokens = 120, temperature = 0.3, json = false, writer = false, timeout = timeoutMs }) {
    const open = chain.filter((r) => Date.now() >= r.openUntil);
    if (writer) open.sort((a, b) => (b.model === writerModel) - (a.model === writerModel));
    if (!open.length || !(await withinCap(purpose))) {
      if (chain.length) stats.skipped += 1;
      return null;
    }
    for (const route of open) {
      const text = await attempt(route, { system, user, maxTokens, temperature, json, timeout });
      if (text) return text;
    }
    return null;
  }

  return { enabled: chain.length > 0, models: chain.map((r) => r.model), complete, stats };
}
