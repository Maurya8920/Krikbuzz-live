import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { getBallsSince, getMatches, type Match } from '../balls.js';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { requireAdmin } from '../middleware/auth.js';
import { buildScorecard } from '../scorecard.js';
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
}

export function matchRoutes({ db, requireAuth, findMatch, simulators }: MatchRouteOptions): Router {
  const router = Router();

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

  // The match runs by itself. An admin can use this to bowl the next ball at once.
  router.post('/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
    const match = await findMatch(String(req.params.id));
    const simulator = simulators.get(match.id);
    if (!simulator) throw new HttpError(409, 'This match is not simulated');
    res.json({ ball: await simulator.bowl() });
  });

  return router;
}
