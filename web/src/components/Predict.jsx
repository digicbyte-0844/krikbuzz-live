import { useEffect, useState } from 'react';
import { BUCKETS, pointsFor } from '@shared/cricket.js';
import { api, MATCH_ID } from '../lib/api.js';
import { useAuth } from '../hooks/useAuth.jsx';
import { Icon } from './Icon.jsx';
import { EmptyState, InlineError } from './States.jsx';

const BUCKET_HINT = { '0-5': 'Tight over', '6-10': 'Par over', '11+': 'Big over' };

function teamFor(target, balls) {
  const last = balls[balls.length - 1];
  if (!last) return null;
  if (target.innings === last.innings) return last.battingTeam;
  return target.innings === last.innings + 1 ? last.bowlingTeam : null;
}

export function Predict({ nextPrediction, balls, leaderboard, lastOverResult }) {
  const { user, openDialog } = useAuth();
  const [mine, setMine] = useState([]);
  const [choice, setChoice] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    if (!user) return setMine([]);
    api(`/api/matches/${MATCH_ID}/predictions/me`)
      .then((r) => setMine(r.predictions))
      .catch(() => {});
  }, [user]);

  // An over finished: score my pick locally with the same rule as the server.
  useEffect(() => {
    if (!lastOverResult) return;
    const { innings, over, runs } = lastOverResult;
    setMine((list) => {
      const pick = list.find((p) => p.innings === innings && p.over === over && p.status === 'pending');
      if (!pick) return list;
      const points = pointsFor(pick.bucket, runs);
      setToast({ points, runs, over });
      return list.map((p) => (p === pick ? { ...p, status: 'scored', points, actualRuns: runs } : p));
    });
    // Then confirm with the server: a pick is void if its over was never bowled.
    if (user)
      api(`/api/matches/${MATCH_ID}/predictions/me`)
        .then((r) => setMine(r.predictions))
        .catch(() => {});
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [lastOverResult, user]);

  useEffect(() => {
    setChoice(null);
    setError('');
  }, [nextPrediction?.innings, nextPrediction?.over]);

  const target = nextPrediction;
  const existing = target && mine.find((p) => p.innings === target.innings && p.over === target.over);
  const team = target && teamFor(target, balls);

  async function submit(e) {
    e.preventDefault();
    if (!choice) return setError('Pick a bucket first.');
    setBusy(true);
    setError('');
    try {
      const { prediction } = await api(`/api/matches/${MATCH_ID}/predictions`, {
        method: 'POST',
        body: { innings: target.innings, over: target.over, bucket: choice },
      });
      setMine((list) => [prediction, ...list]);
    } catch (err) {
      if (err.code === 'PREDICTION_LOCKED') setError('Too late: that over has started. Predict the next one.');
      else if (err.code === 'ALREADY_PREDICTED') setError('You already predicted this over.');
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const myRow = user && leaderboard.find((r) => r.userId === user.id);

  return (
    <div className="predict">
      {toast && (
        <div className={`toast ${toast.points ? 'toast-win' : ''}`} role="status">
          Over {toast.over} went for {toast.runs}.{' '}
          {toast.points ? <strong>+{toast.points} points!</strong> : 'No points this time.'}
        </div>
      )}

      <section className="card" aria-labelledby="predict-title">
        <h2 id="predict-title" className="card-title">
          Predict the next over
        </h2>
        {!target ? (
          <p className="muted">Loading the next over…</p>
        ) : (
          <>
            <p className="predict-target">
              <span className="num">Over {target.over}</span>
              {team && <span className="muted"> {team} batting,</span>}
              <span className="muted"> {target.innings % 2 === 1 ? '1st' : '2nd'} innings</span>
            </p>
            {!user ? (
              <div className="signin-prompt">
                <p>Sign in to predict and climb the leaderboard.</p>
                <button type="button" className="btn btn-primary" onClick={openDialog}>
                  Sign in to play
                </button>
              </div>
            ) : existing ? (
              <p className="locked-in" role="status">
                <Icon name="check" />
                <span>
                  You called <strong>{existing.bucket}</strong> runs. It is scored when the over ends.
                </span>
              </p>
            ) : (
              <form onSubmit={submit}>
                <fieldset className="buckets">
                  <legend className="visually-hidden">Runs in over {target.over}</legend>
                  {BUCKETS.map((b) => (
                    <label key={b} className={`bucket ${choice === b ? 'is-picked' : ''}`}>
                      <input type="radio" name="bucket" value={b} checked={choice === b} onChange={() => setChoice(b)} />
                      <span className="bucket-runs num">{b}</span>
                      <span className="bucket-hint">{BUCKET_HINT[b]}</span>
                    </label>
                  ))}
                </fieldset>
                <InlineError>{error}</InlineError>
                <button type="submit" className="btn btn-primary btn-block" disabled={busy || !choice}>
                  {busy ? 'Locking in…' : 'Lock in prediction'}
                </button>
              </form>
            )}
            <p className="rules">10 points for the right bucket, 3 for the one next to it. One pick per over.</p>
          </>
        )}
      </section>

      {user && mine.length > 0 && (
        <section className="card" aria-labelledby="mine-title">
          <h2 id="mine-title" className="card-title">
            Your picks
          </h2>
          <ul className="picks">
            {mine.slice(0, 6).map((p) => (
              <li key={p.id} className="pick">
                <span>
                  Over {p.over} <span className="muted">{p.innings % 2 === 1 ? '1st' : '2nd'} inn</span>
                </span>
                <span className="num">{p.bucket}</span>
                <span className={`chip chip-${p.status === 'scored' ? (p.points ? 'win' : 'loss') : p.status}`}>
                  {p.status === 'pending' ? 'pending' : p.status === 'void' ? 'not bowled' : `+${p.points}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card" aria-labelledby="lb-title">
        <h2 id="lb-title" className="card-title">
          Leaderboard {myRow && <span className="muted">You are number {myRow.rank}</span>}
        </h2>
        {leaderboard.length === 0 ? (
          <EmptyState icon="trophy" title="No scores yet">
            Points appear after the first predicted over ends.
          </EmptyState>
        ) : (
          <ol className="leaderboard">
            {leaderboard.map((r) => (
              <li key={r.userId} className={`lb-row ${user?.id === r.userId ? 'is-me' : ''}`}>
                <span className={`lb-rank rank-${r.rank}`}>{r.rank}</span>
                <span className="lb-name">{r.name}</span>
                <span className="lb-exact muted" title="Exact predictions">
                  {r.exact} exact
                </span>
                <span className="lb-points num">{r.points}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
