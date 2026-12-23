import { useState } from 'react';
import { RunChart } from './RunChart.jsx';
import { EmptyState } from './States.jsx';

export function Scorecard({ innings, balls, oversPerInnings }) {
  const [pick, setPick] = useState(null);
  if (!innings.length) return <EmptyState title="Scorecard appears after the first ball" />;
  const active = innings.find((i) => i.innings === pick) ?? innings[innings.length - 1];

  return (
    <div className="scorecard">
      {innings.length > 1 && (
        <div className="segmented" role="group" aria-label="Choose innings">
          {innings.map((i) => (
            <button
              key={i.innings}
              type="button"
              className="segment"
              aria-pressed={i.innings === active.innings}
              onClick={() => setPick(i.innings)}
            >
              {i.battingTeam.split(' ')[0]}{' '}
              <span className="num">
                {i.runs}/{i.wickets}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="card-tables">
        <div className="card table-wrap">
          <table className="card-table">
            <caption>
              {active.battingTeam} batting{' '}
              <span className="num">
                {active.runs}/{active.wickets}
              </span>{' '}
              ({active.overs} ov)
            </caption>
            <thead>
              <tr>
                <th scope="col">Batter</th>
                <th scope="col" className="num">
                  R
                </th>
                <th scope="col" className="num">
                  B
                </th>
                <th scope="col" className="num">
                  4s
                </th>
                <th scope="col" className="num">
                  6s
                </th>
                <th scope="col" className="num">
                  SR
                </th>
              </tr>
            </thead>
            <tbody>
              {active.batters.map((b) => (
                <tr key={b.name}>
                  <th scope="row">
                    <span className="cell-name">{b.name}</span>
                    <span className="cell-sub">{b.out ? b.dismissal : 'not out'}</span>
                  </th>
                  <td className="num strong">{b.runs}</td>
                  <td className="num">{b.balls}</td>
                  <td className="num">{b.fours}</td>
                  <td className="num">{b.sixes}</td>
                  <td className="num">{b.strikeRate.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">
                  Extras{' '}
                  <span className="cell-sub">
                    wd {active.extras.wides}, nb {active.extras.noBalls}
                  </span>
                </th>
                <td className="num" colSpan={5}>
                  {active.extras.total}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="card table-wrap">
          <table className="card-table">
            <caption>{active.bowlingTeam} bowling</caption>
            <thead>
              <tr>
                <th scope="col">Bowler</th>
                <th scope="col" className="num">
                  O
                </th>
                <th scope="col" className="num">
                  R
                </th>
                <th scope="col" className="num">
                  W
                </th>
                <th scope="col" className="num">
                  Econ
                </th>
              </tr>
            </thead>
            <tbody>
              {active.bowlers.map((b) => (
                <tr key={b.name}>
                  <th scope="row">{b.name}</th>
                  <td className="num">{b.overs}</td>
                  <td className="num">{b.runs}</td>
                  <td className="num strong">{b.wickets}</td>
                  <td className="num">{b.economy.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card-tables">
        <RunChart innings={innings} balls={balls} oversPerInnings={oversPerInnings} />
        {active.fallOfWickets.length > 0 && (
          <div className="card fow">
            <h2>Fall of wickets</h2>
            <p className="fow-list">
              {active.fallOfWickets.map((f) => (
                <span key={f.wicket} className="fow-item">
                  <span className="num">
                    {f.wicket}-{f.runs}
                  </span>{' '}
                  ({f.batter}, {f.overs} ov)
                </span>
              ))}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
