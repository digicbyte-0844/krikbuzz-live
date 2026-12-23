/**
 * Ask the match, by text or by voice (bonus). Voice uses the browser's
 * SpeechRecognition; answers can be read aloud with speechSynthesis.
 */
import { useEffect, useRef, useState } from 'react';
import { api, MATCH_ID } from '../lib/api.js';
import { Icon } from './Icon.jsx';
import { InlineError } from './States.jsx';

const SUGGESTIONS = [
  'Who is the top scorer?',
  "What's the score?",
  'Who has the most wickets?',
  'How many sixes so far?',
  'What do they need to win?',
  'Who is bowling?',
];

const SOURCE = {
  ai: { label: 'AI, checked against the data', cls: 'badge-ai' },
  data: { label: 'From match data', cls: 'badge-data' },
  refusal: { label: "Can't answer", cls: 'badge-refusal' },
};

const Recognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

export function Ask() {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(false);
  const recRef = useRef(null);

  useEffect(() => () => recRef.current?.abort(), []);

  async function ask(q) {
    const text = q.trim();
    if (text.length < 3) return setError('Type a question first.');
    setBusy(true);
    setError('');
    try {
      const res = await api(`/api/matches/${MATCH_ID}/ask`, { method: 'POST', body: { question: text } });
      setHistory((h) => [{ id: Date.now(), question: text, ...res }, ...h].slice(0, 20));
      setQuestion('');
      if (speak && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(res.answer));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function listen() {
    if (!Recognition) return;
    if (listening) return recRef.current?.stop();
    const rec = new Recognition();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const said = e.results[0][0].transcript;
      setQuestion(said);
      ask(said);
    };
    rec.onerror = (e) =>
      setError(e.error === 'not-allowed' ? 'Microphone permission was denied.' : 'Could not hear that. Try again.');
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <div className="ask">
      <section className="card">
        <h2 className="card-title">Ask the match</h2>
        <p className="muted small">Answers come only from balls already bowled. If the data can't answer, it says so.</p>
        <form
          className="ask-form"
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
        >
          <label htmlFor="ask-input" className="visually-hidden">
            Your question
          </label>
          <input
            id="ask-input"
            className="input"
            value={question}
            maxLength={300}
            placeholder={listening ? 'Listening…' : 'e.g. Who is the top scorer?'}
            onChange={(e) => setQuestion(e.target.value)}
          />
          {Recognition && (
            <button
              type="button"
              className={`btn btn-icon ${listening ? 'is-on pulse' : ''}`}
              onClick={listen}
              aria-pressed={listening}
              title="Ask with your voice"
            >
              <Icon name="mic" />
              <span className="visually-hidden">{listening ? 'Stop listening' : 'Ask with voice'}</span>
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Thinking…' : 'Ask'}
          </button>
        </form>
        <InlineError>{error}</InlineError>

        <div className="suggestions" role="group" aria-label="Suggested questions">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" className="chip-btn" onClick={() => ask(s)} disabled={busy}>
              {s}
            </button>
          ))}
        </div>
        {'speechSynthesis' in window && (
          <label className="toggle">
            <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} />
            Read answers aloud
          </label>
        )}
      </section>

      <ol className="answers" aria-live="polite" aria-label="Answers">
        {busy && (
          <li className="answer">
            <div className="skeleton-group" aria-hidden="true">
              <div className="skeleton" style={{ width: '70%' }} />
              <div className="skeleton" style={{ width: '45%' }} />
            </div>
          </li>
        )}
        {history.map((h) => (
          <li key={h.id} className="answer">
            <p className="answer-q">{h.question}</p>
            <p className="answer-a">{h.answer}</p>
            <span className={`badge ${SOURCE[h.source]?.cls ?? ''}`}>{SOURCE[h.source]?.label ?? h.source}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
