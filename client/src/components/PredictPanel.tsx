import { useState } from 'react';
import type { Bucket, Prediction } from '../api';
import { OVERS_PER_INNINGS, type Ball, type Scorecard } from '../cricket';

const CHOICES: { bucket: Bucket; label: string }[] = [
  { bucket: '0-5', label: '0–5' },
  { bucket: '6-10', label: '6–10' },
  { bucket: '11+', label: '11+' },
];
const labelOf = (bucket: Bucket) => CHOICES.find((c) => c.bucket === bucket)!.label;

/** The over that opens next. null when the match is finished or in its last over. */
function nextOver(last: Ball, card: Scorecard): { innings: 1 | 2; over: number } | null {
  if (card.result) return null;
  const firstInningsDone = last.innings === 1 && card.target !== null;
  if (!firstInningsDone && last.over + 1 < OVERS_PER_INNINGS) {
    return { innings: last.innings, over: last.over + 1 };
  }
  return last.innings === 1 ? { innings: 2, over: 0 } : null;
}

const overName = (innings: number, over: number) =>
  `over ${over + 1}${innings === 2 ? ' of the chase' : ''}`;

interface Props {
  balls: Ball[];
  card: Scorecard;
  predictions: Prediction[];
  loggedIn: boolean;
  offline: boolean;
  onPredict: (innings: 1 | 2, over: number, bucket: Bucket) => Promise<void>;
  onLogin: () => void;
}

export default function PredictPanel({ balls, card, predictions, loggedIn, offline, onPredict, onLogin }: Props) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ key: string; text: string } | null>(null);
  const last = balls.at(-1)!;
  const next = nextOver(last, card);
  const key = next ? `${last.runId}-${next.innings}-${next.over}` : '';
  const mine = next
    ? predictions.find((p) => p.runId === last.runId && p.innings === next.innings && p.over === next.over)
    : undefined;
  const scored = predictions.findLast((p) => p.runId === last.runId && p.points !== null);

  async function pick(bucket: Bucket) {
    if (!next || offline) return;
    setBusy(true);
    setProblem(null);
    try {
      await onPredict(next.innings, next.over, bucket);
    } catch (err) {
      setProblem({ key, text: (err as Error).message });
    }
    setBusy(false);
  }

  return (
    <section className="card p-5 sm:px-7" aria-labelledby="predict-title">
      {next ? (
        <>
          <h2 id="predict-title" className="text-lg font-medium">
            How many runs in {overName(next.innings, next.over)}?
          </h2>
          <p className="mt-1 text-sm text-neutral-300">
            {mine
              ? `Your pick is in. ${labelOf(mine.bucket)} runs.`
              : 'One pick, no changes. It locks when the over starts.'}
          </p>
          {loggedIn ? (
            <div className="mt-4 grid grid-cols-3 gap-2">
              {CHOICES.map(({ bucket, label }) => (
                <button
                  key={bucket}
                  type="button"
                  disabled={busy || !!mine || offline}
                  aria-pressed={mine?.bucket === bucket}
                  aria-label={`${label} runs`}
                  onClick={() => pick(bucket)}
                  className={`min-h-14 rounded-lg text-xl font-medium tabular-nums transition-colors ${
                    mine?.bucket === bucket
                      ? 'bg-primary-500 text-neutral-950'
                      : 'bg-neutral-700 enabled:hover:bg-primary-900 disabled:text-neutral-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              onClick={onLogin}
              disabled={offline}
              className="button button-main mt-4 px-6"
            >
              Log in to predict
            </button>
          )}
        </>
      ) : (
        <>
          <h2 id="predict-title" className="text-lg font-medium">
            {card.result ? 'Match finished' : 'Last over of the match'}
          </h2>
          <p className="mt-1 text-sm text-neutral-300">Predictions open again in the next match.</p>
        </>
      )}
      {offline && next && !mine && (
        <p role="status" className="offline-note mt-3">
          You're offline — predictions will work when connection returns.
        </p>
      )}
      <div role="alert">
        {problem?.key === key && next && (
          <p className="mt-3 rounded-lg bg-error-900 px-3 py-2 text-sm text-error-200">{problem.text}</p>
        )}
      </div>
      {scored && <LastResult balls={balls} prediction={scored} />}
    </section>
  );
}

function LastResult({ balls, prediction }: { balls: Ball[]; prediction: Prediction }) {
  const runs = balls
    .filter((b) => b.innings === prediction.innings && b.over === prediction.over)
    .reduce((sum, b) => sum + b.runsBat + b.extras, 0);
  return (
    <p role="status" className="mt-4 border-t border-white/10 pt-4 text-sm">
      <span className="font-medium">
        {prediction.points ? `+${prediction.points} points` : 'No points'}
      </span>{' '}
      <span className="text-neutral-300">
        for {overName(prediction.innings, prediction.over)}: {runs} {runs === 1 ? 'run' : 'runs'}, you
        picked {labelOf(prediction.bucket)}
      </span>
    </p>
  );
}
