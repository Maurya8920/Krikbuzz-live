import type { LeaderboardRow } from '../api';

interface Props {
  rows: LeaderboardRow[] | null;
  error: string;
  onRetry: () => void;
  userId: number | null;
}

const cell = 'py-3 text-right tabular-nums';

export default function Leaderboard({ rows, error, onRetry, userId }: Props) {
  if (error && !rows) {
    return (
      <div role="alert" className="p-5">
        <p>{error}</p>
        <button type="button" onClick={onRetry} className="button button-main mt-4 px-6">
          Try again
        </button>
      </div>
    );
  }
  if (!rows) return <p className="p-5 text-neutral-300">Loading leaderboard…</p>;
  if (rows.length === 0) {
    return <p className="p-5 text-neutral-300">Nobody is here yet. Predict the next over to be first.</p>;
  }
  return (
    <div className="p-5">
      <p className="text-sm text-neutral-300">
        10 points for the right pick, 3 for the one next to it. Points add up over every match.
      </p>
      <table className="mt-3 w-full">
        <thead className="text-sm text-neutral-300">
          <tr>
            <th scope="col" className="w-10 py-2 text-left font-normal">
              <span className="sr-only">Rank</span>
            </th>
            <th scope="col" className="py-2 text-left font-normal">
              Fan
            </th>
            <th scope="col" className="py-2 text-right font-normal">
              Right picks
            </th>
            <th scope="col" className="py-2 text-right font-normal">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.userId} className="border-t border-white/10">
              <td className="py-3 text-neutral-300 tabular-nums">{row.rank}</td>
              <th scope="row" className="py-3 text-left font-medium wrap-anywhere">
                {row.name}
                {row.userId === userId && <span className="font-normal text-neutral-300"> (you)</span>}
              </th>
              <td className={cell}>
                {row.correct}/{row.predictions}
              </td>
              <td className={`${cell} text-lg font-semibold`}>{row.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
