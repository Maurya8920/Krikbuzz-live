import type { Match } from '../api';
import { ballResult, battingTeam, isBigMoment, overLabels, scoreText } from '../cricket';
import { useMatchFeed } from '../useMatchFeed';
import BallChip from './BallChip';

/** Home page card with the live score, and an alert for each of the last big moments. */
export default function MatchCard({ match }: { match: Match }) {
  const { balls, card, status, offline } = useMatchFeed(match.id, match.runId, match.runSince);
  const last = balls.at(-1);
  const labels = overLabels(balls);
  const moments = balls.filter(isBigMoment).slice(-2).reverse();

  return (
    <div className="space-y-3">
      <a
        href={`#/match/${encodeURIComponent(match.id)}`}
        className="card block transition-colors hover:bg-neutral-800/90"
      >
        <div className="flex items-start justify-between gap-4">
          <h3 className="font-medium">
            {match.teamA} vs {match.teamB}
          </h3>
          <span className="shrink-0 text-sm font-medium">
            {offline
              ? 'Offline'
              : status === 'live'
                ? 'Live'
                : status === 'connecting'
                  ? 'Connecting…'
                  : 'Reconnecting…'}
          </span>
        </div>
        {last ? (
          <dl className="mt-3 space-y-1">
            {card.innings.map((innings) => (
              <div key={innings.innings} className="flex items-baseline justify-between gap-4">
                <dt className="text-neutral-300">{battingTeam(match, last.runId, innings.innings)}</dt>
                <dd className="tabular-nums">
                  <span className="text-xl font-semibold">{scoreText(innings)}</span>{' '}
                  <span className="text-sm text-neutral-300">({innings.overs} ov)</span>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-3 text-sm text-neutral-300">
            {offline ? 'No saved score on this device yet.' : 'Getting the live score…'}
          </p>
        )}
        <p className="mt-3 text-sm font-medium underline underline-offset-4">Open match centre</p>
      </a>

      {moments.map((ball) => (
        <div key={ball.seq} className="card animate-arrive hidden items-center gap-3 py-3 sm:flex">
          <BallChip ball={ball} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{ballResult(ball)}</p>
            <p className="truncate text-sm text-neutral-300">
              {ball.isWicket ? `Bowler: ${ball.bowler}` : `${ball.batter} off ${ball.bowler}`}
            </p>
          </div>
          <span className="text-sm text-neutral-300 tabular-nums">{labels.get(ball.seq)}</span>
        </div>
      ))}
    </div>
  );
}
