import { useCallback, useEffect, useState } from 'react';
import { getSummary, type InningsSummary } from '../api';

interface Props {
  matchId: string;
  /** The run on screen. Summaries from any other run are the last match's. */
  currentRunId: number;
  /**
   * How many innings are finished (0, 1 or 2), derived from the scorecard.
   * When it changes, a new summary may exist, so fetch again.
   */
  completedInnings: number;
  /** Bumped when the live feed says a summary is ready; refetch then too. */
  summaryVersion?: number;
  offline?: boolean;
}

/** Recaps of finished innings: headline plus three highlights each. */
export default function SummaryPanel({
  matchId,
  currentRunId,
  completedInnings,
  summaryVersion = 0,
  offline = false,
}: Props) {
  const [summaries, setSummaries] = useState<InningsSummary[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setError('');
    getSummary(matchId).then(
      (next) => {
        if (!cancelled) setSummaries(next);
      },
      (err: Error) => {
        // Keep any summaries already on screen; only a first-load failure
        // replaces the panel with an error.
        if (!cancelled) setError(err.message);
      },
    );
    return () => {
      cancelled = true;
    };
    // `offline` is a dependency so coming back online refetches on its own.
  }, [matchId, completedInnings, summaryVersion, attempt, offline]);

  if (error && !summaries) {
    return (
      <div role="alert" className="p-5">
        <p>{offline ? "You're offline — the summary will load when connection returns." : error}</p>
        <button
          type="button"
          onClick={retry}
          disabled={offline}
          className="button button-main mt-4 px-6"
        >
          Try again
        </button>
      </div>
    );
  }
  if (!summaries) {
    return (
      <p className="p-5 text-neutral-300">
        {offline
          ? "You're offline — the summary will load when connection returns."
          : 'Loading summary…'}
      </p>
    );
  }
  if (summaries.length === 0) {
    return <p className="p-5 text-neutral-300">Summary appears when an innings ends.</p>;
  }

  // The server may still send the previous run's summaries until this run's
  // first innings ends. Show this run's when they exist; otherwise show the
  // previous run's, clearly labelled, rather than an empty panel.
  const current = summaries.filter((s) => s.runId === currentRunId);
  const lastMatch = current.length === 0;
  const shown = [...(lastMatch ? summaries : current)].sort((a, b) => a.innings - b.innings);

  return (
    <div className="space-y-6 p-5">
      {error && (
        <p role="status" className="offline-note">
          {offline
            ? "You're offline — showing the last summary loaded."
            : "Couldn't refresh the summary."}
        </p>
      )}
      {shown.map((summary) => (
        <article
          key={`${summary.runId}-${summary.innings}`}
          aria-label={`${lastMatch ? 'Last match, ' : ''}${summary.team} innings summary`}
        >
          <h3 className="flex flex-wrap items-center gap-2 text-sm text-neutral-300">
            <span>
              {summary.team} · Innings {summary.innings}
            </span>
            {lastMatch && (
              <span className="rounded-full border border-white/25 bg-neutral-800 px-2 py-0.5 text-xs font-medium text-neutral-100">
                Last match
              </span>
            )}
          </h3>
          <p className="mt-1 text-lg leading-snug font-medium">{summary.headline}</p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-neutral-100">
            {summary.highlights.map((highlight, index) => (
              <li key={`${index}-${highlight}`}>{highlight}</li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-neutral-300">
            {summary.source === 'ai' ? 'AI summary from match data' : 'Summary from match data'}
          </p>
        </article>
      ))}
    </div>
  );
}
