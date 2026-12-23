import type { Ball, InningsCard } from '../../server/src/scorecard';

// The website and the server count runs with exactly the same code.
export * from '../../server/src/scorecard';

/** Short text for the round chip: 4, W, wd, 2nb... */
export function ballSymbol(ball: Ball): string {
  if (ball.isWicket) return 'W';
  switch (ball.extraType) {
    case 'wide':
      return 'wd';
    case 'noball':
      return ball.runsBat ? `${ball.runsBat}nb` : 'nb';
    case 'bye':
      return `${ball.extras}b`;
    case 'legbye':
      return `${ball.extras}lb`;
    default:
      return String(ball.runsBat);
  }
}

const runs = (n: number) => (n === 0 ? 'no run' : `${n} run${n === 1 ? '' : 's'}`);

/** Plain words for what happened. */
export function ballResult(ball: Ball): string {
  if (ball.isWicket) return `${ball.playerOut} is out, ${ball.wicketType}`;
  switch (ball.extraType) {
    case 'wide':
      return 'Wide';
    case 'noball':
      return ball.runsBat ? `No-ball and ${runs(ball.runsBat)}` : 'No-ball';
    case 'bye':
      return `${ball.extras} bye${ball.extras === 1 ? '' : 's'}`;
    case 'legbye':
      return `${ball.extras} leg bye${ball.extras === 1 ? '' : 's'}`;
    default:
      if (ball.runsBat === 4) return 'Four';
      if (ball.runsBat === 6) return 'Six';
      return runs(ball.runsBat).replace(/^n/, 'N');
  }
}

export const isBigMoment = (ball: Ball): boolean =>
  ball.isWicket || ball.runsBat === 4 || ball.runsBat === 6;

/** "3.4" for the ball just bowled. A wide keeps the number of the ball before it. */
export function overLabels(balls: Ball[]): Map<number, string> {
  const labels = new Map<number, string>();
  let key = '';
  let legal = 0;
  for (const ball of balls) {
    const next = `${ball.runId}-${ball.innings}-${ball.over}`;
    if (next !== key) legal = 0;
    key = next;
    if (ball.isLegal) legal += 1;
    labels.set(ball.seq, `${ball.over}.${legal}`);
  }
  return labels;
}

export const scoreText = (card: InningsCard): string => `${card.runs}/${card.wickets}`;
