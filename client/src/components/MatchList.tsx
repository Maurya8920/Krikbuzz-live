import { useMatches } from '../useMatches';
import { ErrorBox, LoadingBox } from './LoadState';
import MatchCard from './MatchCard';

export default function MatchList() {
  const { matches, error, reload } = useMatches();

  return (
    <section aria-labelledby="matches-title" className="w-full sm:max-w-sm sm:self-end">
      <h2 id="matches-title" className="sr-only">
        Matches
      </h2>
      {error ? (
        <ErrorBox message={error} onRetry={reload} />
      ) : !matches ? (
        <LoadingBox label="Loading matches" />
      ) : matches.length === 0 ? (
        <p className="card text-neutral-300">No matches right now. Please check back later.</p>
      ) : (
        <ul className="space-y-3">
          {matches.map((match) => (
            <li key={match.id}>
              <MatchCard match={match} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
