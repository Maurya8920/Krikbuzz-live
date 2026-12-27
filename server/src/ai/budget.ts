import type { Db } from '../db.js';
import type { AiFeature } from './gemini.js';

/** Calls per day. Below the free limit of about 500 a day for each Flash-Lite model. */
// Summaries are cached per innings, so 40 a day is plenty; past that the
// template summary is used. Ask + moderation + summary share one model and
// stay under its free limit together.
const DAILY_LIMIT: Record<AiFeature, number> = { commentary: 400, ask: 200, moderation: 250, summary: 40 };

/** Counts a call. Returns false once the day's budget is used up. */
export async function useAiBudget(db: Db, feature: AiFeature): Promise<boolean> {
  // Google starts a new day at midnight Pacific time.
  const { rowCount } = await db.query(
    `INSERT INTO ai_usage (day, feature, calls)
     VALUES ((now() AT TIME ZONE 'America/Los_Angeles')::date, $1, 1)
     ON CONFLICT (day, feature) DO UPDATE SET calls = ai_usage.calls + 1 WHERE ai_usage.calls < $2`,
    [feature, DAILY_LIMIT[feature]],
  );
  return rowCount === 1;
}
