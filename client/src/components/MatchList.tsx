import { useMatches } from '../useMatches';
import { ErrorBox, LoadingBox } from './LoadState';
import MatchCard from './MatchCard';

const timeOf = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export default function MatchList() {
  const { matches, error, reload, savedAt, online } = useMatches();

  return (
    <section aria-labelledby="matches-title" className="w-full sm:max-w-sm sm:self-end">
      <h2 id="matches-title" className="sr-only">
        Matches
      </h2>
      {savedAt !== null && matches && (
        <p role="status" className="card mb-3 border-white/25 bg-neutral-800/90 px-5 py-3 font-medium">
          {online
            ? `Couldn't refresh — showing saved matches from ${timeOf(savedAt)}.`
            : `Offline. Score from ${timeOf(savedAt)}.`}
        </p>
      )}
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
