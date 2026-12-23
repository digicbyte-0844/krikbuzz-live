/** How the innings grew, ball by ball, one line per team. Hover, tap or use the arrow keys to read a ball. */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatOvers } from '@shared/cricket.js';
import { teamColor } from '../lib/teams.js';

const H = 220;
const PAD = { top: 16, right: 34, bottom: 26, left: 34 };

function series(balls, innings) {
  return innings.map((inn) => {
    const points = [{ x: 0, runs: 0, wickets: 0, fell: false }];
    for (const b of balls) {
      if (b.innings !== inn.innings) continue;
      const p = { x: b.score.legalBalls, runs: b.score.runs, wickets: b.score.wickets, fell: b.isWicket };
      const last = points[points.length - 1];
      // Wides and no-balls add runs without using a ball: keep one point per ball bowled.
      if (last.x === p.x) points[points.length - 1] = { ...p, fell: p.fell || last.fell };
      else points.push(p);
    }
    return { id: inn.innings, team: inn.battingTeam, color: teamColor(inn.battingTeam), points };
  });
}

export function RunChart({ innings, balls, oversPerInnings }) {
  const id = useId();
  const box = useRef(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState(null);
  const data = useMemo(() => series(balls, innings), [balls, innings]);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const maxX = oversPerInnings * 6;
  const top = Math.max(20, ...data.flatMap((s) => s.points.map((p) => p.runs)));
  const step = top <= 40 ? 10 : top <= 80 ? 20 : 40;
  const maxY = Math.ceil(top / step) * step;
  const x = (v) => PAD.left + (v / maxX) * (width - PAD.left - PAD.right);
  const y = (v) => H - PAD.bottom - (v / maxY) * (H - PAD.top - PAD.bottom);
  const ends = data.map((s) => s.points[s.points.length - 1]);
  const now = ends[ends.length - 1];
  const showEnd = (i) =>
    i === ends.length - 1 || Math.abs(x(ends[i].x) - x(now.x)) > 30 || Math.abs(y(ends[i].runs) - y(now.runs)) > 16;

  function onMove(e) {
    const r = box.current.getBoundingClientRect();
    const v = Math.round(((e.clientX - r.left - PAD.left) / (r.width - PAD.left - PAD.right)) * maxX);
    setAt(Math.min(maxX, Math.max(0, v)));
  }
  function onKeyDown(e) {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (e.key === 'Escape') setAt(null);
    if (!d) return;
    e.preventDefault();
    setAt((v) => Math.min(maxX, Math.max(0, (v ?? now?.x ?? 0) + d)));
  }

  return (
    <section className="card run-chart" aria-labelledby={id}>
      <h2 id={id}>Run race</h2>
      <ul className="chart-key">
        {data.map((s) => (
          <li key={s.id}>
            <i style={{ background: s.color }} />
            {s.team}
          </li>
        ))}
        <li>
          <i className="key-wicket" />
          Wicket
        </li>
      </ul>
      <div
        className="plot"
        ref={box}
        role="group"
        tabIndex={0}
        aria-label="Run chart. Use the left and right arrow keys to read each ball, or open the table below."
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={onKeyDown}
      >
        {width > 0 && (
          <svg width={width} height={H} aria-hidden="true">
            {Array.from({ length: maxY / step + 1 }, (_, i) => i * step).map((v) => (
              <g key={v}>
                <line className="grid-line" x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
                <text className="tick" x={PAD.left - 8} y={y(v) + 4} textAnchor="end">
                  {v}
                </text>
              </g>
            ))}
            {Array.from({ length: oversPerInnings + 1 }, (_, o) => (
              <text key={o} className="tick" x={x(o * 6)} y={H - 6} textAnchor="middle">
                {o === 0 ? 'Over' : o}
              </text>
            ))}
            {at != null && <line className="crosshair" x1={x(at)} x2={x(at)} y1={PAD.top} y2={H - PAD.bottom} />}
            {data.map((s) => (
              <polyline
                key={s.id}
                className="run-line"
                stroke={s.color}
                points={s.points.map((p) => `${x(p.x)},${y(p.runs)}`).join(' ')}
              />
            ))}
            {data.map((s) =>
              s.points
                .filter((p) => p.fell)
                .map((p) => (
                  <circle key={`${s.id}-${p.x}`} className="run-dot" cx={x(p.x)} cy={y(p.runs)} r="5" fill={s.color} />
                )),
            )}
            {data.map(
              (s, i) =>
                showEnd(i) && (
                  <text key={s.id} className="end-label" x={x(ends[i].x) + 8} y={y(ends[i].runs) + 4}>
                    {ends[i].runs}
                  </text>
                ),
            )}
          </svg>
        )}
        {at != null && (
          <div className={`tip ${at > maxX / 2 ? 'tip-left' : ''}`} style={{ left: x(at) }} role="status">
            <p>After {formatOvers(at)} overs</p>
            {data.map((s) => {
              const p = s.points.find((q) => q.x === at);
              return (
                p && (
                  <p key={s.id}>
                    <i style={{ background: s.color }} />
                    <strong className="num">
                      {p.runs}/{p.wickets}
                    </strong>{' '}
                    {s.team}
                  </p>
                )
              );
            })}
          </div>
        )}
      </div>
      <details className="chart-table">
        <summary>Runs in each over</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Over</th>
              {innings.map((i) => (
                <th key={i.innings} scope="col">
                  {i.battingTeam.split(' ')[0]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: oversPerInnings }, (_, i) => i + 1).map((o) => (
              <tr key={o}>
                <th scope="row">{o}</th>
                {innings.map((i) => (
                  <td key={i.innings} className="num">
                    {i.overRuns[o] ?? 'Not bowled'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
