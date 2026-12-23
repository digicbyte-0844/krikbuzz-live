import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, MATCH_ID } from '../lib/api.js';
import { useAuth } from '../hooks/useAuth.jsx';
import { EmptyState, InlineError } from './States.jsx';

const MAX = 280;
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function Chat({ messages }) {
  const { user, openDialog } = useAuth();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const listRef = useRef(null);
  const stickToBottom = useRef(true);

  // Keep the newest message in view unless the fan scrolled up to read.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  function onScroll() {
    const el = listRef.current;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  }

  async function send(e) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/matches/${MATCH_ID}/chat`, { method: 'POST', body: { text: trimmed } });
      setText('');
      stickToBottom.current = true;
    } catch (err) {
      if (err.status === 422) setError(`${err.message}. Keep it friendly!`);
      else if (err.status === 429) {
        setCooldown(err.details?.retryAfterSeconds ?? 5);
        setError('You are sending messages too fast.');
      } else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat">
      <div className="chat-list" ref={listRef} onScroll={onScroll} role="log" aria-label="Fan chat" aria-live="polite">
        {messages.length === 0 ? (
          <EmptyState icon="chat" title="Quiet in the stands">
            Be the first to cheer!
          </EmptyState>
        ) : (
          <ul>
            {messages.map((m) => (
              <li key={m.id} className={`msg ${user?.id === m.userId ? 'is-mine' : ''}`}>
                <p className="msg-meta">
                  <span className="msg-name">{m.userName}</span>
                  <time dateTime={m.createdAt}>{time(m.createdAt)}</time>
                </p>
                <p className="msg-text">{m.text}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {user ? (
        <form className="chat-form" onSubmit={send}>
          <label htmlFor="chat-input" className="visually-hidden">
            Message
          </label>
          <input
            id="chat-input"
            className="input"
            value={text}
            maxLength={MAX}
            autoComplete="off"
            placeholder="Say something about the match…"
            onChange={(e) => {
              setText(e.target.value);
              setError('');
            }}
            aria-describedby="chat-help"
          />
          <button type="submit" className="btn btn-primary" disabled={busy || !text.trim() || cooldown > 0}>
            {cooldown > 0 ? `${cooldown}s` : 'Send'}
          </button>
          <p id="chat-help" className="chat-help">
            <span>5 messages every 10 seconds. AI moderated.</span>
            <span className="num">
              {text.length}/{MAX}
            </span>
          </p>
          <InlineError>{error}</InlineError>
        </form>
      ) : (
        <div className="signin-prompt">
          <p>Sign in to join the conversation.</p>
          <button type="button" className="btn btn-primary" onClick={openDialog}>
            Sign in to chat
          </button>
        </div>
      )}
    </div>
  );
}
