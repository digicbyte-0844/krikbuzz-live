/**
 * Minimal client for any OpenAI-compatible chat completions API (Groq,
 * OpenRouter, Gemini's OpenAI endpoint, a local Ollama...). Plain fetch, no SDK.
 *
 * It never throws and never hangs: every call has a timeout, and after a
 * rate limit or server error a short circuit breaker skips the LLM entirely.
 * A `null` result tells the caller to use its deterministic fallback, so the
 * product keeps working when the AI provider is slow, down or out of quota.
 */
import { log } from '../logger.js';

export function createLlm({ apiKey, baseUrl, model, timeoutMs }) {
  let openUntil = 0; // circuit breaker: skip calls until this time
  const stats = { calls: 0, ok: 0, failed: 0, skipped: 0 };

  async function complete({ system, user, maxTokens = 120, temperature = 0.3, json = false }) {
    if (!apiKey) return null;
    if (Date.now() < openUntil) {
      stats.skipped += 1;
      return null;
    }
    stats.calls += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          ...(json ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
      if (!res.ok) {
        const retryAfter = Number(res.headers.get('retry-after')) || 0;
        if (res.status === 429 || res.status >= 500) openUntil = Date.now() + Math.max(retryAfter * 1000, 15_000);
        stats.failed += 1;
        log.warn('llm http error', { status: res.status });
        return null;
      }
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (!text) {
        stats.failed += 1;
        return null;
      }
      stats.ok += 1;
      return text;
    } catch (err) {
      stats.failed += 1;
      openUntil = Date.now() + 5_000;
      log.warn('llm call failed', { err: err.name === 'AbortError' ? 'timeout' : err.message });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return { enabled: Boolean(apiKey), model, complete, stats };
}
