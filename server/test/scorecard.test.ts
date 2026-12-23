import { describe, expect, it } from 'vitest';
import { battingTeam, buildScorecard, type Delivery } from '../src/scorecard.js';
import { generateMatch, SQUADS } from '../src/simulator/engine.js';

const ball = (changes: Partial<Delivery> = {}): Delivery => ({
  innings: 1,
  over: 0,
  ballInOver: 1,
  batter: 'A',
  nonStriker: 'B',
  bowler: 'X',
  runsBat: 0,
  extras: 0,
  extraType: null,
  isLegal: true,
  isWicket: false,
  wicketType: null,
  playerOut: null,
  ...changes,
});

describe('buildScorecard', () => {
  it('is empty before the first ball', () => {
    expect(buildScorecard([])).toEqual({ innings: [], target: null, result: null });
  });

  it('counts every kind of ball correctly', () => {
    const { innings } = buildScorecard([
      ball({ runsBat: 4 }),
      ball({ extraType: 'wide', isLegal: false, extras: 1 }),
      ball({ extraType: 'noball', isLegal: false, extras: 1, runsBat: 6 }),
      ball({ extraType: 'legbye', extras: 1 }),
      ball({ batter: 'B', nonStriker: 'A', isWicket: true, wicketType: 'bowled', playerOut: 'B' }),
      ball({ batter: 'C', nonStriker: 'A', isWicket: true, wicketType: 'run out', playerOut: 'C' }),
    ]);
    const [card] = innings;
    // 4 + wide 1 + no-ball 1 and a six + leg bye 1 = 13, from 4 legal balls.
    expect(card).toMatchObject({ runs: 13, wickets: 2, extras: 3, legalBalls: 4, overs: '0.4', runRate: 19.5 });
    // Faced the four, the no-ball and the leg bye, but not the wide.
    expect(card!.batting[0]).toEqual({ name: 'A', runs: 10, balls: 3, fours: 1, sixes: 1, dismissal: null });
    expect(card!.batting[1]).toMatchObject({ name: 'B', dismissal: 'b X' });
    expect(card!.batting[2]).toMatchObject({ name: 'C', dismissal: 'run out' });
    // The leg bye and the run out do not count for the bowler.
    expect(card!.bowling).toEqual([{ name: 'X', legalBalls: 4, overs: '0.4', runs: 12, wickets: 1 }]);
  });

  it('shows overs from legal balls only', () => {
    const six = Array.from({ length: 6 }, () => ball({ runsBat: 1 }));
    expect(buildScorecard(six).innings[0]).toMatchObject({ overs: '1.0', runRate: 6 });
    const wide = ball({ extraType: 'wide', isLegal: false, extras: 1 });
    expect(buildScorecard([...six, wide]).innings[0]!.overs).toBe('1.0');
  });

  const firstInnings = Array.from({ length: 120 }, () => ball({ runsBat: 1 }));
  const chase = (runs: number[]) => runs.map((runsBat) => ball({ innings: 2, runsBat }));

  it('sets the target as soon as the first innings ends', () => {
    expect(buildScorecard(firstInnings.slice(0, 119)).target).toBeNull();
    expect(buildScorecard(firstInnings)).toMatchObject({ target: 121, result: null });
  });

  it('decides a win by wickets, a win by runs and a tie', () => {
    const win = buildScorecard([...firstInnings, ...chase(Array<number>(21).fill(6))]);
    expect(win.result).toEqual({ winnerInnings: 2, text: 'won by 10 wickets' });
    const loss = buildScorecard([...firstInnings, ...chase([...Array<number>(119).fill(1), 0])]);
    expect(loss.result).toEqual({ winnerInnings: 1, text: 'won by 1 run' });
    const tie = buildScorecard([...firstInnings, ...chase(Array<number>(120).fill(1))]);
    expect(tie.result).toEqual({ winnerInnings: null, text: 'Match tied' });
  });
});

describe('battingTeam', () => {
  it('changes who bats first in every run', () => {
    const match = { teamA: 'India', teamB: 'Australia' };
    expect(battingTeam(match, 1, 1)).toBe('India');
    expect(battingTeam(match, 1, 2)).toBe('Australia');
    expect(battingTeam(match, 2, 1)).toBe('Australia');
  });
});

describe('generateMatch', () => {
  it('gives the same match for the same seed only', () => {
    const match = (seed: number) => generateMatch(seed, SQUADS.teamA, SQUADS.teamB);
    expect(match(7)).toEqual(match(7));
    expect(match(7)).not.toEqual(match(8));
  });

  it('follows the rules of cricket in 500 different matches', () => {
    for (let seed = 0; seed < 500; seed++) {
      const balls = generateMatch(seed, SQUADS.teamA, SQUADS.teamB);
      const card = buildScorecard(balls);
      expect(card.innings).toHaveLength(2);
      expect(card.result).not.toBeNull();

      for (const innings of card.innings) {
        expect(innings.legalBalls).toBeLessThanOrEqual(120);
        expect(innings.wickets).toBeLessThanOrEqual(10);
        expect(innings.bowling.every((b) => b.legalBalls <= 24)).toBe(true);
        // Three ways to add up the same total.
        const fromBatters = innings.batting.reduce((sum, b) => sum + b.runs, 0) + innings.extras;
        expect(fromBatters).toBe(innings.runs);
      }
      const out = new Set<string>();
      balls.forEach((b, i) => {
        const previous = balls[i - 1];
        if (previous?.innings !== b.innings) out.clear();
        expect(b.batter).not.toBe(b.nonStriker);
        expect(out.has(b.batter) || out.has(b.nonStriker)).toBe(false);
        if (b.playerOut) out.add(b.playerOut);
        if (previous?.innings === b.innings && previous.over !== b.over) {
          expect(b.bowler).not.toBe(previous.bowler);
          expect(balls.filter((x) => x.innings === b.innings && x.over === previous.over && x.isLegal)).toHaveLength(6);
        }
      });
    }
  });
});
