import { z } from 'zod';
import type { Db } from '../db.js';
import { buildScorecard, type Delivery } from '../scorecard.js';
import { SQUADS } from '../simulator/engine.js';
import type { Ai } from './gemini.js';

/**
 * Innings summary in two steps, like "ask the match":
 *   1. Our own code counts the facts from the stored balls.
 *   2. The AI may only rephrase those facts. Its answer is checked number by
 *      number and name by name; anything it invented is thrown away and the
 *      plain template summary is used instead.
 * The result is saved in innings_summaries, so it is written once per innings
 * and survives restarts and the match looping into a new run.
 */

export interface InningsFacts {
  innings: 1 | 2;
  team: string;
  runs: number;
  wickets: number;
  /** Cricket style: "17.3" is 17 overs and 3 legal balls. */
  overs: string;
  legalBalls: number;
  extras: number;
  topScorer: { name: string; runs: number; balls: number; fours: number; sixes: number } | null;
  bestBowler: { name: string; wickets: number; runs: number; overs: string; legalBalls: number } | null;
  /**
   * The biggest over by runs (most wickets, then earliest, on a tie), so the
   * same balls always give the same answer.
   */
  biggestOver: { over: number; runs: number; wickets: number; bowler: string } | null;
  boundaries: { fours: number; sixes: number; total: number };
  /** e.g. "India won by 12 runs" or "Match tied". Only for a finished chase. */
  result: string | null;
}

export interface InningsSummary {
  runId: number;
  innings: 1 | 2;
  team: string;
  headline: string;
  highlights: [string, string, string];
  source: 'ai' | 'template';
}

/** Facts for one innings, counted from its stored balls only. null if it has no balls. */
export function buildInningsFacts(
  balls: Delivery[],
  innings: 1 | 2,
  team: string,
  result: string | null = null,
): InningsFacts | null {
  const own = balls.filter((b) => b.innings === innings);
  const card = buildScorecard(own).innings[0];
  if (!card) return null;

  // Ties: fewer balls faced wins, then whoever batted first.
  const topScorer = [...card.batting].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] ?? null;
  // Ties: fewer runs conceded wins, then whoever bowled first.
  const bestBowler = [...card.bowling].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ?? null;

  const overs = new Map<number, { over: number; runs: number; wickets: number; bowler: string }>();
  for (const ball of own) {
    const entry = overs.get(ball.over) ?? { over: ball.over + 1, runs: 0, wickets: 0, bowler: ball.bowler };
    entry.runs += ball.runsBat + ball.extras;
    if (ball.isWicket) entry.wickets += 1;
    overs.set(ball.over, entry);
  }
  const biggestOver =
    [...overs.values()].sort((a, b) => b.runs - a.runs || b.wickets - a.wickets || a.over - b.over)[0] ?? null;

  const fours = card.batting.reduce((n, b) => n + b.fours, 0);
  const sixes = card.batting.reduce((n, b) => n + b.sixes, 0);

  return {
    innings,
    team,
    runs: card.runs,
    wickets: card.wickets,
    overs: card.overs,
    legalBalls: card.legalBalls,
    extras: card.extras,
    topScorer: topScorer
      ? { name: topScorer.name, runs: topScorer.runs, balls: topScorer.balls, fours: topScorer.fours, sixes: topScorer.sixes }
      : null,
    bestBowler: bestBowler
      ? {
          name: bestBowler.name,
          wickets: bestBowler.wickets,
          runs: bestBowler.runs,
          overs: bestBowler.overs,
          legalBalls: bestBowler.legalBalls,
        }
      : null,
    biggestOver,
    boundaries: { fours, sixes, total: fours + sixes },
    result,
  };
}

const count = (n: number, word: string, plural = `${word}s`) => `${n} ${n === 1 ? word : plural}`;

/** Always available, always grounded: every number and name comes from the facts. */
export function templateSummary(facts: InningsFacts, runId = 0): InningsSummary {
  const { team, topScorer, bestBowler, biggestOver, boundaries } = facts;
  const score =
    facts.wickets >= 10
      ? `${team} are all out for ${facts.runs} in ${facts.overs} overs.`
      : `${team} finish on ${facts.runs}/${facts.wickets} in ${facts.overs} overs.`;
  const headline = facts.result ? `${facts.result}. ${score}` : score;

  const batting = topScorer
    ? `${topScorer.name} top-scored with ${count(topScorer.runs, 'run')} from ${count(topScorer.balls, 'ball')}` +
      (topScorer.fours || topScorer.sixes
        ? `, with ${count(topScorer.fours, 'four')} and ${count(topScorer.sixes, 'six', 'sixes')}.`
        : '.')
    : `${team} hit ${count(boundaries.fours, 'four')} and ${count(boundaries.sixes, 'six', 'sixes')}.`;

  const bowling = bestBowler
    ? bestBowler.wickets > 0
      ? `${bestBowler.name} took ${count(bestBowler.wickets, 'wicket')} for ${count(bestBowler.runs, 'run')} in ${bestBowler.overs} overs.`
      : `${bestBowler.name} bowled ${bestBowler.overs} overs for ${count(bestBowler.runs, 'run')} without a wicket.`
    : `No bowler took a wicket in the innings.`;

  const boundaryLine = `${team} hit ${count(boundaries.fours, 'four')} and ${count(boundaries.sixes, 'six', 'sixes')} in all.`;
  const biggest = biggestOver
    ? `Over ${biggestOver.over} was the biggest of the innings, bringing ${count(biggestOver.runs, 'run')} off ${biggestOver.bowler}. ${boundaryLine}`
    : boundaryLine;

  return { runId, innings: facts.innings, team, headline, highlights: [batting, bowling, biggest], source: 'template' };
}

const replySchema = z.object({ headline: z.string(), highlights: z.array(z.string()) });

const INSTRUCTIONS = `You write a short summary of ONE finished T20 cricket innings, using ONLY the facts given as JSON.

Rules:
- Reply as {"headline":"...","highlights":["...","...","..."]} with exactly 3 highlights.
- Headline at most 80 characters. Each highlight at most 140 characters.
- Every number you write must be copied exactly from the facts, as digits. Never add, subtract or work out a new number. Do not write number words (no "one", "two", "first", "fifty").
- Name only the team and the players named in the facts, with their full names exactly as given.
- Mention the result only if the facts include one, and then exactly as given.
- Say nothing about the target, a chase, the crowd, the pitch, the weather, the toss, captains, records or anything else that is not in the facts.
- Plain, lively wording is fine; inventing a detail is not.`;

/** Every number the AI is allowed to write, taken from the facts. */
function allowedNumbers(facts: InningsFacts): Set<number> {
  const numbers = new Set<number>();
  const add = (n: number | undefined) => {
    if (n !== undefined) numbers.add(n);
  };
  const addOvers = (overs: string) => {
    add(Number(overs));
    for (const part of overs.split('.')) add(Number(part));
  };
  add(facts.innings);
  add(facts.runs);
  add(facts.wickets);
  add(facts.legalBalls);
  add(facts.extras);
  addOvers(facts.overs);
  if (facts.topScorer) {
    add(facts.topScorer.runs);
    add(facts.topScorer.balls);
    add(facts.topScorer.fours);
    add(facts.topScorer.sixes);
  }
  if (facts.bestBowler) {
    add(facts.bestBowler.wickets);
    add(facts.bestBowler.runs);
    add(facts.bestBowler.legalBalls);
    addOvers(facts.bestBowler.overs);
  }
  if (facts.biggestOver) {
    add(facts.biggestOver.over);
    add(facts.biggestOver.runs);
    add(facts.biggestOver.wickets);
  }
  add(facts.boundaries.fours);
  add(facts.boundaries.sixes);
  add(facts.boundaries.total);
  for (const token of facts.result?.match(/\d+(?:\.\d+)?/g) ?? []) add(Number(token));
  return numbers;
}

const NUMBER_WORDS = new Map<string, number>([
  ['zero', 0], ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6],
  ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10], ['eleven', 11], ['twelve', 12],
  ['thirteen', 13], ['fourteen', 14], ['fifteen', 15], ['sixteen', 16], ['seventeen', 17],
  ['eighteen', 18], ['nineteen', 19], ['twenty', 20], ['thirty', 30], ['forty', 40],
  ['fifty', 50], ['sixty', 60], ['seventy', 70], ['eighty', 80], ['ninety', 90], ['hundred', 100],
  ['first', 1], ['second', 2], ['third', 3], ['fourth', 4], ['fifth', 5], ['sixth', 6],
  ['seventh', 7], ['eighth', 8], ['ninth', 9], ['tenth', 10], ['eleventh', 11], ['twelfth', 12],
]);

/** Things the facts do not contain. A summary with one of these was made up. */
const INVENTED =
  /\b(crowd|fans|stadium|pitch|dew|weather|toss|captains?|records?|chase[ds]?|chasing|target|defended|defending|champions?|injury|injured|partnership|momentum|pressure|confident\w*|struggl\w*|dominat\w*|thriller|classic)\b/i;

/** Result claims. Only allowed when the facts carry that result. */
const RESULT_WORDS = /\b(won|wins|winning|lost|loses|losing|victory|defeat\w*|tied|tie|drawn|draw)\b/i;

/**
 * True only if the AI summary says nothing the facts do not say: exactly 3
 * highlights, length caps, every digit-number and number word present in the
 * facts, and no player named who is not in the facts.
 */
export function isValidAiSummary(
  candidate: { headline: string; highlights: string[] },
  facts: InningsFacts,
): candidate is { headline: string; highlights: [string, string, string] } {
  const headline = candidate.headline.trim();
  const highlights = candidate.highlights.map((h) => h.trim());
  if (headline.length < 10 || headline.length > 80) return false;
  if (highlights.length !== 3) return false;
  if (highlights.some((h) => h.length < 10 || h.length > 140)) return false;
  if (new Set(highlights.map((h) => h.toLowerCase())).size !== 3) return false;

  const text = [headline, ...highlights].join('\n');
  if (/[{}<>]/.test(text) || INVENTED.test(text)) return false;
  // The opponent is not in the facts, so "against <team>" is invented
  // (live AI once wrote "India posts 164 for 3 ... against India").
  if (/\bagainst\s+(india|australia)\b/i.test(text)) return false;
  if (!facts.result && RESULT_WORDS.test(text)) return false;
  // With a result, the claim still has to be that result, not its opposite.
  if (facts.result?.includes('tied') && /\b(won|wins|lost|loses|victory|defeat\w*)\b/i.test(text)) return false;
  if (facts.result?.includes('won by') && /\b(tied|tie|drawn|draw)\b/i.test(text)) return false;
  // Milestones are claims too: only allowed if the top score reached them.
  const top = facts.topScorer?.runs ?? 0;
  if (/\b(century|hundred)\b/i.test(text) && top < 100) return false;
  if (/\b(fifty|half[- ]century)\b/i.test(text) && top < 50) return false;
  if (/\bfirst innings\b/i.test(text) && facts.innings !== 1) return false;
  if (/\bsecond innings\b/i.test(text) && facts.innings !== 2) return false;

  const allowed = allowedNumbers(facts);
  for (const token of text.match(/\d+(?:\.\d+)?/g) ?? []) {
    if (!allowed.has(Number(token))) return false;
  }
  const words = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  for (const word of words) {
    const value = NUMBER_WORDS.get(word);
    if (value !== undefined && !allowed.has(value)) return false;
  }

  // Every player named must be in the facts. Checking name parts catches
  // first-name-only mentions of players who are not in the facts.
  const allowedParts = new Set(
    [facts.topScorer?.name, facts.bestBowler?.name, facts.biggestOver?.bowler]
      .filter((name): name is string => !!name)
      .flatMap((name) => name.toLowerCase().split(' ')),
  );
  const squadParts = new Set(Object.values(SQUADS).flat().flatMap((name) => name.toLowerCase().split(' ')));
  if (words.some((word) => squadParts.has(word) && !allowedParts.has(word))) return false;

  // A capitalised word mid-sentence that is not the team or a named player is
  // somebody (or somewhere) the facts do not mention, e.g. the other team.
  const allowedCapitalised = new Set(
    [facts.team, facts.topScorer?.name, facts.bestBowler?.name, facts.biggestOver?.bowler, facts.result]
      .filter((name): name is string => !!name)
      .flatMap((name) => name.split(' '))
      .concat('Over'),
  );
  for (const line of [headline, ...highlights]) {
    const tokens = line.split(/\s+/);
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
      const sentenceStart = i === 0 || /[.!?]$/.test(tokens[i - 1]!);
      if (!sentenceStart && /^[A-Z][a-z]+$/.test(token) && !allowedCapitalised.has(token)) return false;
    }
  }
  return true;
}

interface StoredRow {
  runId: number;
  innings: 1 | 2;
  headline: string;
  highlights: string[];
  source: 'ai' | 'template';
}

export interface SummaryServiceOptions {
  /** When given, summaries are read from and saved to innings_summaries. */
  db?: Db;
  /** Sends a message to everyone watching a match. Called once, on creation. */
  publish?: (matchId: string, message: object) => void;
}

/**
 * One summary per finished innings, created lazily the first time it is asked
 * for. The result (AI or template) is cached in memory and, with a database,
 * persisted, so repeated requests never call the AI again for the same
 * innings and a previous run's summary can still be shown as "last match".
 */
export class SummaryService {
  private readonly cache = new Map<string, Promise<InningsSummary>>();

  constructor(
    private readonly ai: Ai,
    private readonly options: SummaryServiceOptions = {},
  ) {}

  summaryFor(matchId: string, runId: number, facts: InningsFacts): Promise<InningsSummary> {
    const key = `${matchId}:${runId}:${facts.innings}`;
    let pending = this.cache.get(key);
    if (!pending) {
      // A finished innings never changes, so caching the promise also stops
      // two requests at the same moment from both calling the AI.
      pending = this.write(matchId, runId, facts);
      this.cache.set(key, pending);
      // A failure (e.g. the database blinked) must not be cached forever.
      pending.catch(() => {
        if (this.cache.get(key) === pending) this.cache.delete(key);
      });
      // Runs loop forever; do not keep every summary ever written in memory.
      // The database copy is the durable one.
      if (this.cache.size > 50) this.cache.delete(this.cache.keys().next().value!);
    }
    return pending;
  }

  /** Saved summaries of the newest run before `beforeRunId`, oldest innings first. */
  async latestStoredBefore(matchId: string, beforeRunId: number): Promise<Omit<InningsSummary, 'team'>[]> {
    if (!this.options.db) return [];
    const { rows } = await this.options.db.query<StoredRow>(
      `SELECT run_id AS "runId", innings, headline, highlights, source
       FROM innings_summaries
       WHERE match_id = $1 AND run_id = (
         SELECT max(run_id) FROM innings_summaries WHERE match_id = $1 AND run_id < $2
       )
       ORDER BY innings`,
      [matchId, beforeRunId],
    );
    return rows.map((row) => ({ ...row, highlights: row.highlights as [string, string, string] }));
  }

  private async write(matchId: string, runId: number, facts: InningsFacts): Promise<InningsSummary> {
    const { db, publish } = this.options;
    if (db) {
      const stored = await this.stored(db, matchId, runId, facts.innings);
      if (stored) return { ...stored, team: facts.team };
    }

    const summary = await this.generate(runId, facts);

    if (db) {
      // ON CONFLICT DO NOTHING: if another server wrote this innings first,
      // its summary wins and we serve that one instead of ours.
      const { rows } = await db.query<{ headline: string }>(
        `INSERT INTO innings_summaries (match_id, run_id, innings, headline, highlights, source)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)
         ON CONFLICT (match_id, run_id, innings) DO NOTHING
         RETURNING headline`,
        [matchId, runId, facts.innings, summary.headline, JSON.stringify(summary.highlights), summary.source],
      );
      if (rows.length === 0) {
        const stored = await this.stored(db, matchId, runId, facts.innings);
        if (stored) return { ...stored, team: facts.team };
      }
    }
    // First creation only: fans watching get it live, later readers use GET.
    publish?.(matchId, { type: 'summary', summary });
    return summary;
  }

  private async stored(
    db: Db,
    matchId: string,
    runId: number,
    innings: 1 | 2,
  ): Promise<Omit<InningsSummary, 'team'> | null> {
    const { rows } = await db.query<StoredRow>(
      `SELECT run_id AS "runId", innings, headline, highlights, source
       FROM innings_summaries WHERE match_id = $1 AND run_id = $2 AND innings = $3`,
      [matchId, runId, innings],
    );
    const row = rows[0];
    return row ? { ...row, highlights: row.highlights as [string, string, string] } : null;
  }

  private async generate(runId: number, facts: InningsFacts): Promise<InningsSummary> {
    const result = await this.ai({
      feature: 'summary',
      instructions: INSTRUCTIONS,
      input: JSON.stringify(facts),
      schema: replySchema,
      timeoutMs: 8_000,
    });
    if (result.ok && isValidAiSummary(result.value, facts)) {
      return {
        runId,
        innings: facts.innings,
        team: facts.team,
        headline: result.value.headline.trim(),
        highlights: result.value.highlights.map((h) => h.trim()) as [string, string, string],
        source: 'ai',
      };
    }
    return templateSummary(facts, runId);
  }
}
