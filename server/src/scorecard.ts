/**
 * Turns a list of balls into a scorecard. Pure code with no imports, because
 * both the server and the website use this same file.
 */
export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';

/** What happened on one ball. */
export interface Delivery {
  innings: 1 | 2;
  /** Starts at 0: over 0 is the first over. */
  over: number;
  /** Position in the over, counting wides and no-balls. Starts at 1. */
  ballInOver: number;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: 'bowled' | 'caught' | 'lbw' | 'run out' | null;
  playerOut: string | null;
}

/** A stored ball, exactly as the API and the WebSocket send it. */
export interface Ball extends Delivery {
  type: 'ball';
  seq: number;
  runId: number;
  commentary: string | null;
  createdAt: string;
}

export interface BattingLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  /** null means not out. */
  dismissal: string | null;
}
export interface BowlingLine {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
}
export interface InningsCard {
  innings: 1 | 2;
  runs: number;
  wickets: number;
  extras: number;
  legalBalls: number;
  /** Cricket style: "3.4" is 3 overs and 4 legal balls. */
  overs: string;
  runRate: number;
  batting: BattingLine[];
  bowling: BowlingLine[];
}
export interface Scorecard {
  innings: InningsCard[];
  /** Runs the second team needs to win. null during the first innings. */
  target: number | null;
  result: { winnerInnings: 1 | 2 | null; text: string } | null;
}

export const OVERS_PER_INNINGS = 20;
export const MAX_WICKETS = 10;

export const formatOvers = (legalBalls: number): string =>
  `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

export const runRate = (runs: number, legalBalls: number): number =>
  legalBalls === 0 ? 0 : Math.round((runs * 600) / legalBalls) / 100;

/** The teams take turns to bat first: team A in odd runs, team B in even runs. */
export function battingTeam<T>(match: { teamA: T; teamB: T }, runId: number, innings: 1 | 2): T {
  return (runId % 2 === 1) === (innings === 1) ? match.teamA : match.teamB;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function dismissalText(ball: Delivery): string {
  switch (ball.wicketType) {
    case 'bowled':
      return `b ${ball.bowler}`;
    case 'lbw':
      return `lbw b ${ball.bowler}`;
    case 'caught':
      return `caught, b ${ball.bowler}`;
    default:
      return ball.wicketType ?? 'out';
  }
}

/** Pass the balls of ONE run, in seq order. */
export function buildScorecard(balls: Delivery[]): Scorecard {
  const cards: InningsCard[] = [];

  for (const ball of balls) {
    let card = cards.find((c) => c.innings === ball.innings);
    if (!card) {
      card = {
        innings: ball.innings,
        runs: 0,
        wickets: 0,
        extras: 0,
        legalBalls: 0,
        overs: '0.0',
        runRate: 0,
        batting: [],
        bowling: [],
      };
      cards.push(card);
    }

    card.runs += ball.runsBat + ball.extras;
    card.extras += ball.extras;
    if (ball.isLegal) card.legalBalls += 1;
    if (ball.isWicket) card.wickets += 1;

    const batter = battingLine(card, ball.batter);
    battingLine(card, ball.nonStriker);
    batter.runs += ball.runsBat;
    // A wide is not a ball faced. A no-ball is.
    if (ball.extraType !== 'wide') batter.balls += 1;
    if (ball.runsBat === 4) batter.fours += 1;
    if (ball.runsBat === 6) batter.sixes += 1;
    if (ball.isWicket && ball.playerOut) {
      battingLine(card, ball.playerOut).dismissal = dismissalText(ball);
    }

    const bowler = bowlingLine(card, ball.bowler);
    if (ball.isLegal) bowler.legalBalls += 1;
    // Byes and leg byes are not the bowler's fault.
    bowler.runs += ball.runsBat + (ball.isLegal ? 0 : ball.extras);
    if (ball.isWicket && ball.wicketType !== 'run out') bowler.wickets += 1;
  }

  for (const card of cards) {
    card.overs = formatOvers(card.legalBalls);
    card.runRate = runRate(card.runs, card.legalBalls);
    for (const line of card.bowling) line.overs = formatOvers(line.legalBalls);
  }

  const first = cards.find((c) => c.innings === 1);
  const second = cards.find((c) => c.innings === 2);
  const firstDone = !!first && (!!second || isInningsOver(first));
  const target = firstDone ? first.runs + 1 : null;
  return { innings: cards, target, result: matchResult(second, target) };
}

const isInningsOver = (card: InningsCard): boolean =>
  card.wickets >= MAX_WICKETS || card.legalBalls >= OVERS_PER_INNINGS * 6;

function matchResult(second: InningsCard | undefined, target: number | null): Scorecard['result'] {
  if (!second || target === null) return null;
  if (second.runs >= target) {
    return { winnerInnings: 2, text: `won by ${plural(MAX_WICKETS - second.wickets, 'wicket')}` };
  }
  if (!isInningsOver(second)) return null;
  const margin = target - 1 - second.runs;
  if (margin === 0) return { winnerInnings: null, text: 'Match tied' };
  return { winnerInnings: 1, text: `won by ${plural(margin, 'run')}` };
}

function battingLine(card: InningsCard, name: string): BattingLine {
  let line = card.batting.find((b) => b.name === name);
  if (!line) {
    line = { name, runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: null };
    card.batting.push(line);
  }
  return line;
}

function bowlingLine(card: InningsCard, name: string): BowlingLine {
  let line = card.bowling.find((b) => b.name === name);
  if (!line) {
    line = { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0 };
    card.bowling.push(line);
  }
  return line;
}
