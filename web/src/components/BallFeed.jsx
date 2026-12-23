import { useState } from 'react';
import { ballLabel } from '@shared/cricket.js';
import { BallToken } from './ScoreHero.jsx';
import { EmptyState } from './States.jsx';

const PAGE = 40;

function OverSummary({ ball, balls }) {
  const runs = balls.filter((b) => b.innings === ball.innings && b.over === ball.over).reduce((s, b) => s + b.runs, 0);
  return (
    <li className="feed-divider">
      <span>
        {ball.event === 'game_end' ? 'Game over' : ball.event === 'innings_end' ? 'Innings over' : `End of over ${ball.over}`}
      </span>
      <span className="num">
        {runs} runs, {ball.battingTeam.split(' ')[0]} {ball.score.runs}/{ball.score.wickets}
      </span>
    </li>
  );
}

export function BallFeed({ balls, summaries }) {
  const [shown, setShown] = useState(PAGE);
  if (!balls.length) {
    return <EmptyState title="No balls yet">The first delivery is moments away. This feed fills up live.</EmptyState>;
  }
  const recent = balls.slice(-shown).reverse();

  return (
    <div className="feed">
      {summaries
        .slice()
        .sort((a, b) => b.innings - a.innings)
        .map((s) => (
          <article key={s.innings} className="summary-card">
            <p className="summary-kicker">
              {s.inningsOfGame} summary {s.source === 'ai' && <span className="badge badge-ai">AI</span>}
            </p>
            <h2 className="summary-headline">{s.headline}</h2>
            <ol className="summary-list">
              {s.highlights.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ol>
          </article>
        ))}

      <ol className="feed-list" aria-label="Ball by ball, newest first">
        {recent.map((b) => (
          <FeedItem key={b.seq} ball={b} balls={balls} />
        ))}
      </ol>
      {balls.length > shown && (
        <button type="button" className="btn btn-ghost btn-block" onClick={() => setShown((n) => n + PAGE)}>
          Show earlier balls
        </button>
      )}
    </div>
  );
}

function FeedItem({ ball, balls }) {
  return (
    <>
      {ball.event && <OverSummary ball={ball} balls={balls} />}
      <li className={`feed-item ${ball.isWicket ? 'is-wicket' : ball.batRuns >= 4 ? 'is-boundary' : ''}`}>
        <span className="feed-label num">{ballLabel(ball)}</span>
        <BallToken ball={ball} />
        <div className="feed-body">
          <p className="feed-matchup">
            {ball.bowler} to {ball.batter}
            <span className="visually-hidden">
              : {ball.runs} runs{ball.isWicket ? ', wicket' : ''}.
            </span>
          </p>
          {ball.commentary ? (
            <p className="feed-text">
              {ball.commentary}
              {ball.commentarySource === 'ai' && (
                <span className="badge badge-ai" title="AI commentary">
                  AI
                </span>
              )}
            </p>
          ) : (
            <p className="feed-text feed-pending">
              <span className="skeleton skeleton-inline" aria-hidden="true" />
              <span className="visually-hidden">Commentary loading</span>
            </p>
          )}
        </div>
      </li>
    </>
  );
}
