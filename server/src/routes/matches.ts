import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { requireAdmin } from '../middleware/auth.js';

const sinceSchema = z.coerce
  .number('since must be a number')
  .int('since must be a whole number')
  .min(0, 'since must be 0 or more')
  .max(2_147_483_647, 'since is too large')
  .default(0);

export function matchRoutes(db: Db, requireAuth: RequestHandler): Router {
  const router = Router();

  async function assertMatch(id: unknown): Promise<void> {
    const { rowCount } = await db.query('SELECT 1 FROM matches WHERE id = $1', [id]);
    if (!rowCount) throw new HttpError(404, 'Match not found');
  }

  router.get('/', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT id, team_a AS "teamA", team_b AS "teamB", status, current_run_id AS "runId"
       FROM matches ORDER BY created_at, id`,
    );
    res.json({ matches: rows });
  });

  router.get('/:id/balls', async (req, res) => {
    const since = sinceSchema.parse(req.query.since);
    await assertMatch(req.params.id);
    const { rows } = await db.query(
      `SELECT 'ball' AS type, seq, run_id AS "runId", innings, over, ball_in_over AS "ballInOver",
              batter, non_striker AS "nonStriker", bowler, runs_bat AS "runsBat", extras,
              extra_type AS "extraType", is_legal AS "isLegal", is_wicket AS "isWicket",
              wicket_type AS "wicketType", player_out AS "playerOut", commentary,
              created_at AS "createdAt"
       FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq`,
      [req.params.id, since],
    );
    res.json({ balls: rows });
  });

  // The simulator arrives on Day 2. Access control is already real.
  router.post('/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
    await assertMatch(req.params.id);
    res.status(501).json({ error: 'The simulator is not built yet' });
  });

  return router;
}
