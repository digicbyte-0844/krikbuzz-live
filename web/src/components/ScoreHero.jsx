import { ballToken, liveSituation } from '@shared/cricket.js';
import { Crest } from './Crest.jsx';
import { Ground } from './Ground.jsx';

export function tokenClass(ball) {
  if (ball.isWicket) return 'tok-w';
  if (ball.extraType) return 'tok-x';
  if (ball.batRuns === 6) return 'tok-6';
  if (ball.batRuns === 4) return 'tok-4';
  if (ball.batRuns === 0) return 'tok-0';
  return 'tok-r';
}

export function BallToken({ ball }) {
  return (
    <span className={`tok ${tokenClass(ball)}`} aria-hidden="true">
      {ballToken(ball)}
    </span>
  );
}

function ThisOver({ balls, last }) {
  const over = balls.filter((b) => b.innings === last.innings && b.over === last.over);
  const runs = over.reduce((s, b) => s + b.runs, 0);
  return (
    <div className="this-over">
      <p>
        Over {last.over}, {runs} run{runs === 1 ? '' : 's'}
      </p>
      <ol aria-label={`This over: ${over.map(ballToken).join(', ')}`}>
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

/** What the match needs you to know right now, in one sentence. */
function Equation({ s, current }) {
  if (s.gameComplete)
    return (
      <p className="equation" role="status">
        {s.result}. Next game starts now.
      </p>
    );
  if (s.inningsComplete)
    return (
      <p className="equation" role="status">
        Innings break. {current.bowlingTeam} need {current.runs + 1} to win.
      </p>
    );
  if (s.target)
    return (
      <p className="equation">
        Need <strong>{s.requiredRuns}</strong> from <strong>{s.ballsRemaining}</strong> ball{s.ballsRemaining === 1 ? '' : 's'}
      </p>
    );
  return (
    <p className="equation">
      Batting first, <strong>{s.ballsRemaining}</strong> ball{s.ballsRemaining === 1 ? '' : 's'} left
    </p>
  );
}

function TeamScore({ team, innings, batting }) {
  return (
    <div className={`team ${batting ? 'is-batting' : ''}`}>
      <Crest team={team} size={64} />
      <div className="team-name">
        <h2>{team}</h2>
        <p>{batting ? 'Batting' : innings ? 'Innings complete' : 'Yet to bat'}</p>
      </div>
      {innings && (
        <p className="team-score num">
          {innings.runs}/{innings.wickets}
          <span>{innings.overs} ov</span>
        </p>
      )}
    </div>
  );
}

export function ScoreHero({ match, balls, innings, game, compact = false }) {
  const last = balls[balls.length - 1];
  if (!last) {
    return (
      <section className="hero" aria-label="Score">
        <Ground />
        <div className="wrap hero-wait">
          <h1>{match.title}</h1>
          <p>Players are walking out. First ball any second.</p>
        </div>
      </section>
    );
  }

  const s = liveSituation(last, match.oversPerInnings);
  const current = innings[innings.length - 1];
  const previous = innings.length > 1 ? innings[0] : null;

  if (compact) {
    return (
      <section className="hero hero-compact" aria-label="Score">
        <Ground />
        <div className="wrap">
          <Crest team={current.battingTeam} size={40} />
          <div>
            <h1>{current.battingTeam}</h1>
            <Equation s={s} current={current} />
          </div>
          <p className="team-score num">
            {current.runs}/{current.wickets}
            <span>{current.overs} ov</span>
          </p>
        </div>
      </section>
    );
  }

  const striker = current.batters.find((b) => b.name === s.striker);
  const nonStriker = current.batters.find((b) => b.name === s.nonStriker);
  const bowler = current.bowlers.find((b) => b.name === last.bowler);
  const moment = last.isWicket ? 'Wicket' : last.batRuns === 6 ? 'Six' : last.batRuns === 4 ? 'Four' : null;
  // First side to bat stays on the left for the whole game.
  const first = previous ?? current;
  const second = previous ? current : null;

  return (
    <>
      <section className={`hero ${last.batRuns >= 4 ? 'is-boundary-ball' : ''}`} aria-label="Score">
        <Ground />
        <div className="wrap versus">
          <h1 className="visually-hidden">
            {first.battingTeam} against {first.bowlingTeam}
          </h1>
          <TeamScore team={first.battingTeam} innings={first} batting={!second} />
          <TeamScore team={first.bowlingTeam} innings={second} batting={Boolean(second)} />
          <div className="state">
            <p className="hero-meta">
              Game {game}, {second ? '2nd' : '1st'} innings
              {moment && (
                <span key={last.seq} className={`moment moment-${moment.toLowerCase()}`}>
                  {moment}
                </span>
              )}
            </p>
            <Equation s={s} current={current} />
            <p className="rates num">
              Run rate {current.runRate.toFixed(2)}
              {s.requiredRate != null && !s.inningsComplete && <span>Required {s.requiredRate.toFixed(2)}</span>}
            </p>
          </div>
        </div>
      </section>

      <div className="wrap">
        <section className="now" aria-label="At the crease">
          <ul className="players">
            {!s.inningsComplete &&
              [striker, nonStriker].filter(Boolean).map((b) => (
                <li key={b.name} className={b.name === s.striker ? 'on-strike' : ''}>
                  <span className="player">
                    {b.name}
                    <span>{b.name === s.striker ? 'On strike' : 'Batting'}</span>
                  </span>
                  <span className="num">
                    <strong>{b.runs}</strong> ({b.balls})
                  </span>
                </li>
              ))}
            {bowler && (
              <li>
                <span className="player">
                  {bowler.name}
                  <span>Bowling</span>
                </span>
                <span className="num">
                  <strong>
                    {bowler.wickets}/{bowler.runs}
                  </strong>{' '}
                  ({bowler.overs})
                </span>
              </li>
            )}
          </ul>
          <ThisOver balls={balls} last={last} />
        </section>
      </div>
    </>
  );
}
