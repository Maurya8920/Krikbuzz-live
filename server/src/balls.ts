import type { Db } from './db.js';
import type { Ball } from './scorecard.js';

/** The one place that says how a stored ball looks in JSON. */
export const BALL_COLUMNS = `
  'ball' AS type, seq, run_id AS "runId", innings, over, ball_in_over AS "ballInOver",
  batter, non_striker AS "nonStriker", bowler, runs_bat AS "runsBat", extras,
  extra_type AS "extraType", is_legal AS "isLegal", is_wicket AS "isWicket",
  wicket_type AS "wicketType", player_out AS "playerOut", commentary, created_at AS "createdAt"`;

/** Every ball after `since`, in order. */
export async function getBallsSince(db: Db, matchId: string, since: number): Promise<Ball[]> {
  const { rows } = await db.query<Ball>(
    `SELECT ${BALL_COLUMNS} FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq`,
    [matchId, since],
  );
  return rows;
}

/** Every ball of the newest run before `runId`, or null if there is none. */
export async function getPreviousRunBalls(
  db: Db,
  matchId: string,
  runId: number,
): Promise<{ runId: number; balls: Ball[] } | null> {
  const { rows } = await db.query<Ball>(
    `SELECT ${BALL_COLUMNS} FROM balls
     WHERE match_id = $1 AND run_id = (
       SELECT max(run_id) FROM balls WHERE match_id = $1 AND run_id < $2
     )
     ORDER BY seq`,
    [matchId, runId],
  );
  return rows.length ? { runId: rows[0]!.runId, balls: rows } : null;
}

export interface Match {
  id: string;
  teamA: string;
  teamB: string;
  status: 'upcoming' | 'live' | 'completed';
  runId: number;
  /** Pass this as ?since= to get every ball of the current run. */
  runSince: number;
}

export async function getMatches(db: Db, id?: string): Promise<Match[]> {
  const { rows } = await db.query<Match>(
    `SELECT m.id, m.team_a AS "teamA", m.team_b AS "teamB", m.status, m.current_run_id AS "runId",
            COALESCE((SELECT min(seq) - 1 FROM balls WHERE match_id = m.id AND run_id = m.current_run_id),
                     (SELECT max(seq) FROM balls WHERE match_id = m.id), 0) AS "runSince"
     FROM matches m WHERE $1::text IS NULL OR m.id = $1 ORDER BY m.created_at, m.id`,
    [id ?? null],
  );
  return rows;
}
