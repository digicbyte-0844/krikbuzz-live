/** Simulator controls, rendered only for admins. The server enforces the role too (403 for fans). */
import { useState } from 'react';
import { api, MATCH_ID } from '../lib/api.js';

export function AdminBar() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');

  async function send(body) {
    setError('');
    try {
      const res = await api(`/api/matches/${MATCH_ID}/simulate`, { method: 'POST', body });
      setStatus(res.simulator ?? { forwarded: true });
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="admin-bar" aria-label="Admin simulator controls">
      <span className="admin-title">Simulator</span>
      <button type="button" className="btn btn-sm" onClick={() => send({ action: 'step' })}>
        Bowl a ball
      </button>
      <button type="button" className="btn btn-sm" onClick={() => send({ action: 'pause' })}>
        Pause
      </button>
      <button type="button" className="btn btn-sm" onClick={() => send({ action: 'resume' })}>
        Resume
      </button>
      <label className="admin-speed">
        <span className="visually-hidden">Ball interval</span>
        <select
          className="input input-sm"
          defaultValue=""
          onChange={(e) => e.target.value && send({ action: 'speed', intervalMs: Number(e.target.value) })}
        >
          <option value="" disabled>
            Speed
          </option>
          <option value="1000">1 ball / 1s</option>
          <option value="2500">1 ball / 2.5s</option>
          <option value="3000">1 ball / 3s</option>
        </select>
      </label>
      {status && (
        <span className="muted small" role="status">
          {status.forwarded
            ? 'Sent to simulator instance'
            : status.paused
              ? `Paused (auto-resumes)`
              : `Running · ${status.intervalMs}ms`}
        </span>
      )}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </section>
  );
}
