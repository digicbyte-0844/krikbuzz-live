import { ballToken, liveSituation } from '@shared/cricket.js';

export function tokenClass(ball) {
  if (ball.isWicket) return 'tok-w';
  if (ball.extraType) return 'tok-x';
  if (ball.batRuns === 6) return 'tok-6';
  if (ball.batRuns === 4) return 'tok-4';
  if (ball.batRuns === 0) return 'tok-0';
  return 'tok-r';
}

export function BallToken({ ball, size = '' }) {
  return (
    <span className={`tok ${tokenClass(ball)} ${size}`} aria-hidden="true">
      {ballToken(ball)}
    </span>
  );
}

function ThisOver({ balls, last }) {
  const over = balls.filter((b) => b.innings === last.innings && b.over === last.over);
  const runs = over.reduce((s, b) => s + b.runs, 0);
  return (
    <div className="this-over">
      <span className="this-over-label">
        Over {last.over}
        <span className="muted"> · {runs} run{runs === 1 ? '' : 's'}</span>
      </span>
      <ol className="this-over-balls" aria-label={`This over: ${over.map(ballToken).join(', ')}`}>
        {over.map((b) => (
          <li key={b.seq}>
            <BallToken ball={b} />
          </li>
        ))}
        {Array.from({ length: Math.max(0, 6 - over.filter((b) => b.isLegal).length) }, (_, i) => (
          <li key={`e${i}`}>
            <span className="tok tok-empty" aria-hidden="true" />
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ScoreHero({ match, balls, innings, game, compact = false }) {
  const last = balls[balls.length - 1];
  if (!last) {
    return (
      <div className="hero hero-empty">
        <p className="hero-kicker">{match.title}</p>
        <p className="hero-wait">Players are walking out. First ball any second…</p>
      </div>
    );
  }

  const s = liveSituation(last, match.oversPerInnings);
  const current = innings[innings.length - 1];
  const previous = innings.length > 1 ? innings[0] : null;
  const striker = current.batters.find((b) => b.name === s.striker);
  const nonStriker = current.batters.find((b) => b.name === s.nonStriker);
  const bowler = current.bowlers.find((b) => b.name === last.bowler);
  const inningsLabel = last.innings % 2 === 1 ? '1st innings' : '2nd innings';

  // Re-keying on seq replays the flash animation for each big moment.
  const flash = last.isWicket ? 'flash-wicket' : last.batRuns >= 4 ? 'flash-boundary' : '';

  return (
    <div className={`hero ${flash} ${compact ? 'hero-compact' : ''}`} key={flash ? last.seq : 'hero'}>
      <div className="hero-top">
        <span className="hero-kicker">
          Game {game} · {inningsLabel} · {match.oversPerInnings} overs
        </span>
        {last.isWicket && <span className="moment moment-w">WICKET</span>}
        {!last.isWicket && last.batRuns === 6 && <span className="moment moment-6">SIX</span>}
        {!last.isWicket && last.batRuns === 4 && <span className="moment moment-4">FOUR</span>}
      </div>

      {previous && (
        <p className="hero-other">
          {previous.battingTeam} <strong className="num">{previous.runs}/{previous.wickets}</strong>{' '}
          <span className="muted">({previous.overs} ov)</span>
        </p>
      )}

      <div className="hero-score">
        <h1 className="hero-team">{current.battingTeam}</h1>
        <p className="hero-runs">
          <span className="num big">
            {current.runs}/{current.wickets}
          </span>
          <span className="hero-overs num">({current.overs})</span>
        </p>
      </div>

      <dl className="hero-stats">
        <div>
          <dt>CRR</dt>
          <dd className="num">{current.runRate.toFixed(2)}</dd>
        </div>
        {s.target && !s.inningsComplete && (
          <>
            <div>
              <dt>Target</dt>
              <dd className="num">{s.target}</dd>
            </div>
            <div>
              <dt>Need</dt>
              <dd className="num">
                {s.requiredRuns} <span className="muted">off {s.ballsRemaining}</span>
              </dd>
            </div>
            <div>
              <dt>RRR</dt>
              <dd className="num">{s.requiredRate?.toFixed(2) ?? '–'}</dd>
            </div>
          </>
        )}
      </dl>

      {s.gameComplete ? (
        <p className="result-banner" role="status">
          🏆 {s.result}. Next game starts now.
        </p>
      ) : s.inningsComplete ? (
        <p className="result-banner" role="status">
          Innings break. {current.bowlingTeam} need {current.runs + 1} to win.
        </p>
      ) : (
        <div className="hero-players">
          <div className="players-bat">
            {[striker, nonStriker].filter(Boolean).map((b) => (
              <p key={b.name} className="player-line">
                <span className="player-name">
                  {b.name}
                  {b.name === s.striker && <span className="strike" aria-label="on strike">*</span>}
                </span>
                <span className="num">
                  {b.runs} <span className="muted">({b.balls})</span>
                </span>
              </p>
            ))}
          </div>
          {bowler && (
            <p className="player-line bowler-line">
              <span className="player-name">
                <span aria-hidden="true">⚾ </span>
                {bowler.name}
              </span>
              <span className="num">
                {bowler.wickets}/{bowler.runs} <span className="muted">({bowler.overs})</span>
              </span>
            </p>
          )}
        </div>
      )}

      <ThisOver balls={balls} last={last} />
    </div>
  );
}
