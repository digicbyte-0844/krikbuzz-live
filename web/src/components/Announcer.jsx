/**
 * Screen-reader announcer. A ball every few seconds would be noisy, so only
 * moments that matter are announced: wickets, boundaries, over and innings ends.
 */
import { useEffect, useState } from 'react';
import { ballLabel } from '@shared/cricket.js';

function describe(ball) {
  const score = `${ball.battingTeam} ${ball.score.runs} for ${ball.score.wickets} after ${ball.score.overs} overs.`;
  if (ball.event === 'game_end') return `Game over. ${ball.result}. ${score}`;
  if (ball.event === 'innings_end') return `Innings complete. ${score} Target ${ball.score.runs + 1}.`;
  if (ball.isWicket) return `Wicket! ${ball.dismissed} is out, ${ball.wicketKind}. ${score}`;
  if (ball.batRuns === 6) return `Six by ${ball.batter}! ${score}`;
  if (ball.batRuns === 4) return `Four by ${ball.batter}. ${score}`;
  if (ball.event === 'over_end') return `End of over. ${score}`;
  return null;
}

export function Announcer({ ball }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!ball) return;
    const msg = describe(ball);
    if (msg) setText(`${ballLabel(ball)}. ${msg}`);
  }, [ball]);
  return (
    <div className="visually-hidden" aria-live="polite" aria-atomic="true">
      {text}
    </div>
  );
}
