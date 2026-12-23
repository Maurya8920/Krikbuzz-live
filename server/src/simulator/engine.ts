import { MAX_WICKETS, OVERS_PER_INNINGS, type Delivery } from '../scorecard.js';

/** Invented players, so no real cricketer gets made-up scores. */
export const SQUADS = {
  teamA: [
    'Aarav Mehta', 'Rohan Iyer', 'Kabir Rathore', 'Dev Malhotra', 'Arjun Nair', 'Ishaan Verma',
    'Vihaan Joshi', 'Samar Gill', 'Nikhil Rao', 'Zaid Khan', 'Tejas Kulkarni',
  ],
  teamB: [
    'Jack Harlow', 'Liam Prescott', 'Noah Whitby', 'Cooper Dalton', 'Ethan Boyd', 'Lachlan Reid',
    'Max Fenwick', 'Tom Ashby', 'Riley Carver', 'Oscar Blythe', 'Hugo Lang',
  ],
};

type Outcome =
  | { kind: 'runs'; runs: number }
  | { kind: 'wicket' }
  | { kind: 'wide' }
  | { kind: 'noball' }
  | { kind: 'bye' | 'legbye' };

/** Random numbers that repeat exactly for the same seed (mulberry32). */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: () => number, options: [T, number][]): T {
  let roll = random() * options.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [value, weight] of options) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return options[options.length - 1]![0];
}

/** Every ball of a full T20 match. The same seed always gives the same match. */
export function generateMatch(seed: number, battingFirst: string[], battingSecond: string[]): Delivery[] {
  const random = createRandom(seed);
  const first = generateInnings(random, 1, battingFirst, battingSecond, Infinity);
  const firstRuns = first.reduce((sum, b) => sum + b.runsBat + b.extras, 0);
  return [...first, ...generateInnings(random, 2, battingSecond, battingFirst, firstRuns + 1)];
}

function generateInnings(
  random: () => number,
  innings: 1 | 2,
  batters: string[],
  fielders: string[],
  target: number,
): Delivery[] {
  const balls: Delivery[] = [];
  const bowlers = fielders.slice(-6).map((name) => ({ name, overs: 0 }));
  let striker = 0;
  let nonStriker = 1;
  let nextBatter = 2;
  let runs = 0;
  let wickets = 0;
  let previousBowler = '';
  let freeHit = false;

  for (let over = 0; over < OVERS_PER_INNINGS; over++) {
    const bowler = chooseBowler(random, bowlers, previousBowler, over);
    bowler.overs += 1;
    previousBowler = bowler.name;

    for (let legal = 0, ballInOver = 1; legal < 6; ballInOver++) {
      const outcome = chooseOutcome(random, over, wickets, freeHit);
      const ball: Delivery = {
        innings,
        over,
        ballInOver,
        batter: batters[striker]!,
        nonStriker: batters[nonStriker]!,
        bowler: bowler.name,
        runsBat: 0,
        extras: 0,
        extraType: null,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        playerOut: null,
      };
      /** Runs the batters actually ran. An odd number swaps their ends. */
      let ran = 0;

      switch (outcome.kind) {
        case 'runs':
          ball.runsBat = ran = outcome.runs;
          break;
        case 'wicket':
          ball.isWicket = true;
          ball.playerOut = ball.batter;
          ball.wicketType = pick(random, [['caught', 60], ['bowled', 20], ['lbw', 12], ['run out', 8]]);
          break;
        case 'wide':
          ball.extraType = 'wide';
          ball.isLegal = false;
          ball.extras = 1;
          break;
        case 'noball':
          ball.extraType = 'noball';
          ball.isLegal = false;
          ball.extras = 1;
          ball.runsBat = ran = pick(random, [[0, 40], [1, 30], [2, 8], [4, 14], [6, 8]]);
          break;
        default:
          ball.extraType = outcome.kind;
          ball.extras = ran = pick(random, [[1, 75], [2, 10], [4, 15]]);
      }

      balls.push(ball);
      runs += ball.runsBat + ball.extras;
      if (ball.isLegal) legal += 1;
      // The free hit stays until a legal ball is bowled.
      freeHit = ball.extraType === 'noball' || (freeHit && !ball.isLegal);

      if (ball.isWicket) {
        wickets += 1;
        if (wickets === MAX_WICKETS) return balls;
        striker = nextBatter++;
      }
      if (ran % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
      if (runs >= target) return balls;
    }
    [striker, nonStriker] = [nonStriker, striker];
  }
  return balls;
}

/** Nobody bowls two overs in a row, or more than four in total. */
function chooseBowler(
  random: () => number,
  bowlers: { name: string; overs: number }[],
  previous: string,
  over: number,
) {
  const canBowl = bowlers.filter((b) => b.overs < 4 && b.name !== previous);
  // Whoever has the most overs left goes first, so the innings never runs out of bowlers.
  const fewest = Math.min(...canBowl.map((b) => b.overs));
  const fresh = canBowl.filter((b) => b.overs === fewest);
  const choices = over < OVERS_PER_INNINGS - 6 ? fresh.concat(canBowl) : fresh;
  return choices[Math.floor(random() * choices.length)]!;
}

function chooseOutcome(random: () => number, over: number, wickets: number, freeHit: boolean): Outcome {
  const lastOvers = over >= 16;
  // Later batters score less and get out more.
  const tail = 1 + wickets * 0.07;
  return pick<Outcome>(random, [
    [{ kind: 'runs', runs: 0 }, 33 * tail],
    [{ kind: 'runs', runs: 1 }, 36],
    [{ kind: 'runs', runs: 2 }, 7],
    [{ kind: 'runs', runs: 3 }, 0.5],
    [{ kind: 'runs', runs: 4 }, (lastOvers ? 14 : 11.5) / tail],
    [{ kind: 'runs', runs: 6 }, (lastOvers ? 9 : 4.5) / tail],
    [{ kind: 'wicket' }, freeHit ? 0 : (lastOvers ? 7 : 4.2) * tail],
    [{ kind: 'wide' }, 3.2],
    [{ kind: 'noball' }, 0.6],
    [{ kind: 'bye' }, 0.6],
    [{ kind: 'legbye' }, 1.2],
  ]);
}
