import { ballResult, ballSymbol, type Ball } from '../cricket';

export default function BallChip({ ball }: { ball: Ball }) {
  const look = ball.isWicket
    ? 'bg-white text-neutral-950'
    : ball.runsBat >= 4
      ? 'bg-primary-900 text-white'
      : 'bg-neutral-700 text-neutral-100';
  return (
    <span
      role="img"
      aria-label={ballResult(ball)}
      className={`grid h-9 min-w-9 shrink-0 place-items-center rounded-full px-1.5 text-sm font-semibold ${look}`}
    >
      {ballSymbol(ball)}
    </span>
  );
}
