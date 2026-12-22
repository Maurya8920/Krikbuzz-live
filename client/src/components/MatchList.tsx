import { useCallback, useEffect, useState } from 'react';
import { getMatches, type Match } from '../api';

const STATUS = { live: 'Live', upcoming: 'Upcoming', completed: 'Finished' };

export default function MatchList() {
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    setMatches(null);
    getMatches().then(setMatches, (err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  return (
    <section
      aria-labelledby="matches-title"
      aria-busy={!matches && !error}
      className="w-full sm:max-w-sm sm:self-end"
    >
      <h2 id="matches-title" className="sr-only">
        Matches
      </h2>
      {error ? (
        <div role="alert" className="card">
          <p>{error}</p>
          <button type="button" onClick={load} className="button button-main mt-4 px-6">
            Try again
          </button>
        </div>
      ) : !matches ? (
        <div role="status" className="card">
          <span className="sr-only">Loading matches</span>
          <div className="h-5 w-3/5 animate-pulse rounded bg-neutral-700" />
          <div className="mt-2 h-4 w-2/5 animate-pulse rounded bg-neutral-700" />
        </div>
      ) : matches.length === 0 ? (
        <p className="card text-neutral-300">No matches right now. Please check back later.</p>
      ) : (
        <ul className="space-y-3">
          {matches.map((match) => (
            <li key={match.id} className="card flex items-start justify-between gap-4">
              <div>
                <h3 className="font-medium">
                  {match.teamA} vs {match.teamB}
                </h3>
                <p className="mt-0.5 text-sm text-neutral-300">Ball-by-ball score coming soon</p>
              </div>
              <span className="text-sm font-medium">{STATUS[match.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
