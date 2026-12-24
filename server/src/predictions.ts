import type { Db } from './db.js';
import { HttpError } from './errors.js';
import { BUCKETS, bucketForRuns, pointsFor, type Bucket } from './scoring.js';

export interface OverId {
  runId: number;
  innings: number;
  over: number;
}

export interface Prediction extends OverId {
  bucket: Bucket;
  /** null until the over is finished. */
  points: number | null;
}

export interface LeaderboardRow {
  rank: number;
  userId: number;
  name: string;
  points: number;
  /** How many times the fan picked exactly the right bucket. */
  correct: number;
  predictions: number;
}

const COLUMNS = 'run_id AS "runId", innings, over, bucket, points';

/** Saves a prediction for an over of the current run that has not started yet. */
export async function addPrediction(
  db: Db,
  matchId: string,
  userId: number,
  input: { innings: number; over: number; bucket: Bucket },
): Promise<Prediction> {
  // One statement checks the lock and saves, so nothing can slip in between.
  // A ball is shown to fans only after it is saved, so nobody can know the first
  // ball of an over while this check still says the over is open.
  const { rows } = await db.query<Prediction>(
    `INSERT INTO predictions (user_id, match_id, run_id, innings, over, bucket)
     SELECT $1, m.id, m.current_run_id, $3::smallint, $4::smallint, $5
     FROM matches m
     WHERE m.id = $2 AND NOT EXISTS (
       SELECT 1 FROM balls b
       WHERE b.match_id = m.id AND b.run_id = m.current_run_id
         AND (b.innings, b.over) >= ($3::smallint, $4::smallint))
     ON CONFLICT DO NOTHING
     RETURNING ${COLUMNS}`,
    [userId, matchId, input.innings, input.over, input.bucket],
  );
  if (rows[0]) return rows[0];

  const { rowCount: alreadyPredicted } = await db.query(
    `SELECT 1 FROM predictions p JOIN matches m ON m.id = p.match_id AND m.current_run_id = p.run_id
     WHERE p.user_id = $1 AND p.match_id = $2 AND p.innings = $3 AND p.over = $4`,
    [userId, matchId, input.innings, input.over],
  );
  throw new HttpError(
    409,
    alreadyPredicted ? 'You already predicted this over' : 'Predictions for this over are locked',
  );
}

/** One fan's predictions in the current run, oldest over first. */
export async function getMyPredictions(db: Db, matchId: string, userId: number): Promise<Prediction[]> {
  const { rows } = await db.query<Prediction>(
    `SELECT ${COLUMNS} FROM predictions
     WHERE match_id = $1 AND user_id = $2
       AND run_id = (SELECT current_run_id FROM matches WHERE id = $1)
     ORDER BY innings, over`,
    [matchId, userId],
  );
  return rows;
}

/**
 * Gives points for every finished over that has none yet. `finished` is the over
 * that just ended. Older overs are included, so a crash never loses points, and
 * running this twice changes nothing.
 */
export async function scorePredictions(db: Db, matchId: string, finished: OverId): Promise<number> {
  const { rows: overs } = await db.query<OverId & { runs: number }>(
    `WITH pending AS (
       SELECT DISTINCT run_id, innings, over FROM predictions WHERE match_id = $1 AND points IS NULL)
     SELECT p.run_id AS "runId", p.innings, p.over, sum(b.runs_bat + b.extras)::int AS runs
     FROM pending p
     JOIN balls b ON b.match_id = $1
       AND (b.run_id, b.innings, b.over) = (p.run_id, p.innings, p.over)
     GROUP BY p.run_id, p.innings, p.over
     HAVING count(*) FILTER (WHERE b.is_legal) = 6
       OR (p.run_id, p.innings, p.over) = ($2::int, $3::smallint, $4::smallint)
       OR EXISTS (SELECT 1 FROM balls later WHERE later.match_id = $1
                  AND (later.run_id, later.innings, later.over) > (p.run_id, p.innings, p.over))`,
    [matchId, finished.runId, finished.innings, finished.over],
  );

  let scored = 0;
  for (const { runId, innings, over, runs } of overs) {
    const actual = bucketForRuns(runs);
    const { rowCount } = await db.query(
      `UPDATE predictions
       SET points = CASE bucket WHEN '0-5' THEN $5::smallint WHEN '6-10' THEN $6::smallint ELSE $7::smallint END
       WHERE match_id = $1 AND run_id = $2 AND innings = $3 AND over = $4 AND points IS NULL`,
      [matchId, runId, innings, over, ...BUCKETS.map((picked) => pointsFor(picked, actual))],
    );
    scored += rowCount ?? 0;
  }
  return scored;
}

/** Total points over every run of the match. Fans with equal points share a rank. */
export async function getLeaderboard(db: Db, matchId: string): Promise<LeaderboardRow[]> {
  const { rows } = await db.query<LeaderboardRow>(
    `SELECT rank() OVER (ORDER BY COALESCE(sum(p.points), 0) DESC)::int AS rank,
            u.id::int AS "userId", u.name,
            COALESCE(sum(p.points), 0)::int AS points,
            count(*) FILTER (WHERE p.points = 10)::int AS correct,
            count(*)::int AS predictions
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY points DESC, correct DESC, u.name, u.id
     LIMIT 50`,
    [matchId],
  );
  return rows;
}
