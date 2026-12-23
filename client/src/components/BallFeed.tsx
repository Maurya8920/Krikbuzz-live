import { useState } from 'react';
import { ballResult, overLabels, type Ball } from '../cricket';
import BallChip from './BallChip';

const PAGE = 12;

export default function BallFeed({ balls }: { balls: Ball[] }) {
  const [limit, setLimit] = useState(PAGE);
  const labels = overLabels(balls);
  const shown = balls.slice(-limit).reverse();

  return (
    <section className="card p-0 lg:col-start-2 lg:row-span-2 lg:row-start-1" aria-labelledby="feed-title">
      <h2 id="feed-title" className="p-5 pb-3 text-lg font-medium">
        Ball by ball
      </h2>
      <ol>
        {shown.map((ball, i) => {
          const newer = shown[i - 1];
          const startsInnings = newer && newer.innings !== ball.innings;
          return (
            <li
              key={ball.seq}
              className={`animate-arrive flex items-center gap-3 border-t px-5 py-3 ${startsInnings ? 'border-white/60' : 'border-white/10'}`}
            >
              <span className="w-9 shrink-0 text-sm text-neutral-300 tabular-nums">
                {labels.get(ball.seq)}
              </span>
              <BallChip ball={ball} />
              <div className="min-w-0">
                <p className="font-medium">{ballResult(ball)}</p>
                <p className="text-sm text-neutral-300">
                  {ball.bowler} to {ball.batter}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {balls.length > limit && (
        <div className="border-t border-white/10 p-3">
          <button
            type="button"
            onClick={() => setLimit(limit + PAGE)}
            className="button button-quiet w-full"
          >
            Show earlier balls
          </button>
        </div>
      )}
    </section>
  );
}
