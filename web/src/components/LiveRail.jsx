/** Beside the feed: the next prediction, the run chart, and who leads the fans. */
import { Icon } from './Icon.jsx';
import { RunChart } from './RunChart.jsx';

export function LiveRail({ innings, balls, match, nextPrediction, leaderboard, onTab }) {
  return (
    <aside className="rail" aria-label="Match extras">
      {nextPrediction && (
        <button type="button" className="predict-cta" onClick={() => onTab('predict')}>
          <span>
            <strong>
              How many runs in over {nextPrediction.over}
              {balls.length > 0 && nextPrediction.innings !== balls[balls.length - 1].innings ? ' of the next innings' : ''}?
            </strong>
            Call it and win up to 10 points.
          </span>
          <Icon name="next" />
        </button>
      )}
      <div className="rail-extra">
        <RunChart innings={innings} balls={balls} oversPerInnings={match.oversPerInnings} />
        <section className="card" aria-labelledby="rail-lb">
          <h2 id="rail-lb">Top fans</h2>
          {leaderboard.length ? (
            <ol className="mini-lb">
              {leaderboard.slice(0, 5).map((r) => (
                <li key={r.userId}>
                  <span className="num">{r.rank}</span>
                  <span className="lb-name">{r.name}</span>
                  <strong className="num">{r.points}</strong>
                </li>
              ))}
            </ol>
          ) : (
            <p className="note">Nobody has scored yet. The first right call takes the lead.</p>
          )}
        </section>
      </div>
    </aside>
  );
}
