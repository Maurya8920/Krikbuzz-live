import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { noAi, type Ai } from '../ai/gemini.js';
import { buildInningsFacts, SummaryService, type InningsSummary } from '../ai/summary.js';
import { getBallsSince, getMatches, getPreviousRunBalls, type Match } from '../balls.js';
import { SlidingRateLimit } from '../chat/rateLimit.js';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { requireAdmin } from '../middleware/auth.js';
import {
  battingTeam,
  buildScorecard,
  MAX_WICKETS,
  OVERS_PER_INNINGS,
  type Ball,
  type InningsCard,
} from '../scorecard.js';
import type { Simulator } from '../simulator/simulator.js';

const sinceSchema = z.coerce
  .number('since must be a number')
  .int('since must be a whole number')
  .min(0, 'since must be 0 or more')
  .max(2_147_483_647, 'since is too large')
  .default(0);

interface MatchRouteOptions {
  db: Db;
  requireAuth: RequestHandler;
  findMatch: (id: string) => Promise<Match>;
  simulators: Map<string, Simulator>;
  ai?: Ai;
  /** Sends a message to everyone watching a match. */
  publish?: (matchId: string, message: object) => void;
}

export function matchRoutes({
  db,
  requireAuth,
  findMatch,
  simulators,
  ai = noAi,
  publish = () => {},
}: MatchRouteOptions): Router {
  const router = Router();
  // One service per app, so its per-innings cache survives between requests.
  const summaries = new SummaryService(ai, { db, publish });
  // One extra ball a second per admin, so simulate cannot be used to race
  // through a match (or hammer the database) with a script.
  const simulateLimit = new SlidingRateLimit(1, 1_000);

  router.get('/', async (_req, res) => {
    for (const simulator of simulators.values()) simulator.touch();
    res.json({ matches: await getMatches(db) });
  });

  router.get('/:id/balls', async (req, res) => {
    const since = sinceSchema.parse(req.query.since);
    const match = await findMatch(req.params.id);
    res.json({ balls: await getBallsSince(db, match.id, since) });
  });

  router.get('/:id/scorecard', async (req, res) => {
    const match = await findMatch(req.params.id);
    const balls = (await getBallsSince(db, match.id, match.runSince)).filter((b) => b.runId === match.runId);
    res.json({ match, lastSeq: balls.at(-1)?.seq ?? match.runSince, ...buildScorecard(balls) });
  });

  /**
   * Summaries for each finished innings of the current run, plus the latest
   * completed run before it (so the UI can show "last match" while a new run
   * is still in its first innings). Empty until an innings has finished.
   * Facts are counted from the stored balls; the AI only rephrases them, and
   * a summary is created (saved, and published to watchers) on first request.
   */
  router.get('/:id/summary', async (req, res) => {
    const match = await findMatch(req.params.id);
    const balls = (await getBallsSince(db, match.id, match.runSince)).filter((b) => b.runId === match.runId);
    const current = await runSummaries(match, match.runId, balls, false);

    let previous: InningsSummary[] = [];
    const previousRun = await getPreviousRunBalls(db, match.id, match.runId);
    if (previousRun) {
      // Only a completed run counts as "last match": both innings finished.
      previous = await runSummaries(match, previousRun.runId, previousRun.balls, true);
    }
    if (previous.length === 0) {
      // The old balls may have been deleted (only recent runs are kept), but
      // a saved summary is still there to show.
      previous = (await summaries.latestStoredBefore(match.id, match.runId)).map((stored) => ({
        ...stored,
        team: battingTeam(match, stored.runId, stored.innings),
      }));
    }
    res.json({ summaries: [...current, ...previous] });
  });

  /** Summaries for the finished innings of one run. `completedOnly` needs a result. */
  async function runSummaries(
    match: Match,
    runId: number,
    balls: Ball[],
    completedOnly: boolean,
  ): Promise<InningsSummary[]> {
    const card = buildScorecard(balls);
    if (completedOnly && !card.result) return [];
    const over = (innings: InningsCard | undefined): boolean =>
      !!innings && (innings.wickets >= MAX_WICKETS || innings.legalBalls >= OVERS_PER_INNINGS * 6);
    const first = card.innings.find((i) => i.innings === 1);
    const second = card.innings.find((i) => i.innings === 2);
    // Innings 1 is done once innings 2 starts or it runs out of wickets/overs.
    // Innings 2 is done when the result is decided (target reached, or
    // wickets/overs used up), which is exactly when buildScorecard has one.
    const finished: (1 | 2)[] = [
      ...((second || over(first)) && first ? [1 as const] : []),
      ...(second && card.result ? [2 as const] : []),
    ];
    const result =
      card.result?.winnerInnings != null
        ? `${battingTeam(match, runId, card.result.winnerInnings)} ${card.result.text}`
        : (card.result?.text ?? null);

    const resultSummaries: InningsSummary[] = [];
    for (const innings of finished) {
      const facts = buildInningsFacts(
        balls,
        innings,
        battingTeam(match, runId, innings),
        innings === 2 ? result : null,
      );
      if (facts) resultSummaries.push(await summaries.summaryFor(match.id, runId, facts));
    }
    return resultSummaries;
  }

  // The match runs by itself. An admin can use this to bowl the next ball at once.
  router.post('/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
    const waitSeconds = simulateLimit.hit(String(req.user!.id));
    if (waitSeconds) {
      res.set('Retry-After', String(waitSeconds));
      throw new HttpError(429, 'Too fast. You can bowl one extra ball a second.');
    }
    const match = await findMatch(String(req.params.id));
    const simulator = simulators.get(match.id);
    if (!simulator) throw new HttpError(409, 'This match is not simulated');
    res.json({ ball: await simulator.bowl() });
  });

  return router;
}
