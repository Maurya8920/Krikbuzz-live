import { randomInt } from 'node:crypto';
import { BALL_COLUMNS, getBallsSince } from '../balls.js';
import type { Db } from '../db.js';
import type { OverId } from '../predictions.js';
import { battingTeam, type Ball, type Delivery } from '../scorecard.js';
import { generateMatch, SQUADS } from './engine.js';

/** Under 3 seconds, so a slow database write still keeps "one ball every 3 seconds". */
const BALL_INTERVAL_MS = 2_500;
/** With nobody watching for this long, the match waits and the database can sleep. */
const IDLE_AFTER_MS = 10 * 60_000;
/** Older runs are deleted, so the free database never fills up. */
const RUNS_TO_KEEP = 10;

export interface SimulatorOptions {
  db: Db;
  matchId: string;
  /** Called once for every new ball, in seq order, after it is saved. */
  onBall: (ball: Ball) => void;
  /** Called after the last ball of an over, also when the innings ends early. */
  onOverEnd?: (over: OverId) => void;
  /** Writes the commentary. Both calls must return at once. */
  commentary?: {
    prepare(runId: number, plan: Delivery[], next: number): unknown;
    lineFor(runId: number, index: number, ball: Delivery): string;
  };
  /** True while at least one fan is connected. */
  hasViewers?: () => boolean;
  /** These three are changed only in tests. */
  intervalMs?: number;
  idleAfterMs?: number;
  createPlan?: (seed: number, runId: number) => Delivery[];
}

function defaultPlan(seed: number, runId: number): Delivery[] {
  return generateMatch(seed, battingTeam(SQUADS, runId, 1), battingTeam(SQUADS, runId, 2));
}

/** Another server moved the match on, so our position is out of date. */
class LostTurnError extends Error {}

/** 23505 means the other server saved the same ball or started the same run first. */
const lostTurn = (err: unknown): boolean =>
  err instanceof LostTurnError || (err as { code?: string }).code === '23505';

function sameDelivery(expected: Delivery | undefined, ball: Ball): boolean {
  if (!expected) return false;
  return (Object.keys(expected) as (keyof Delivery)[]).every((key) => expected[key] === ball[key]);
}

interface Position {
  runId: number;
  plan: Delivery[];
  /** Index in the plan of the next ball to bowl. */
  next: number;
  lastSeq: number;
}

/**
 * Bowls one match forever. All state can be rebuilt from the database: the seed
 * recreates the plan, and the number of stored balls says where to continue.
 */
export class Simulator {
  private position: Position | null = null;
  private published: number | null = null;
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private lastActivity = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly createPlan: (seed: number, runId: number) => Delivery[];
  private readonly intervalMs: number;
  private readonly idleAfterMs: number;

  constructor(private readonly options: SimulatorOptions) {
    this.createPlan = options.createPlan ?? defaultPlan;
    this.intervalMs = options.intervalMs ?? BALL_INTERVAL_MS;
    this.idleAfterMs = options.idleAfterMs ?? IDLE_AFTER_MS;
  }

  start(): void {
    this.running = true;
    this.touch();
  }

  async stop(): Promise<void> {
    this.running = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.queue;
  }

  /** Someone is watching. Wakes the match if it was waiting. */
  touch(): void {
    this.lastActivity = Date.now();
    if (this.running && !this.timer) {
      // Another server may have bowled while we waited, so read the database again.
      this.position = null;
      this.schedule(0);
    }
  }

  /** Bowls the next ball now. Calls run one after another, never together. */
  bowl(): Promise<Ball> {
    const result = this.queue.then(() => this.bowlNext());
    this.queue = result.catch(() => {});
    return result;
  }

  private schedule(delay: number): void {
    this.timer = setTimeout(async () => {
      const startedAt = Date.now();
      if (this.options.hasViewers?.()) this.lastActivity = startedAt;
      if (startedAt - this.lastActivity > this.idleAfterMs) {
        this.timer = undefined;
        return;
      }
      try {
        await this.bowl();
      } catch (err) {
        console.error('Simulator will retry:', (err as Error).message);
      }
      if (this.running) this.schedule(Math.max(0, this.intervalMs - (Date.now() - startedAt)));
    }, delay);
  }

  private async bowlNext(retry = true): Promise<Ball> {
    try {
      let position = this.position ?? (await this.load());
      if (position.next >= position.plan.length) {
        position = await this.startRun(position.runId + 1, position.lastSeq);
      }
      this.options.commentary?.prepare(position.runId, position.plan, position.next);
      const ball = await this.save(position);
      this.position = { ...position, next: position.next + 1, lastSeq: ball.seq };
      this.publish(ball);
      const following = position.plan[position.next + 1];
      if (following?.over !== ball.over || following.innings !== ball.innings) {
        this.options.onOverEnd?.({ runId: ball.runId, innings: ball.innings, over: ball.over });
      }
      return ball;
    } catch (err) {
      this.position = null;
      if (lostTurn(err)) {
        const latest = await this.catchUp();
        if (latest) return latest;
        if (retry) return this.bowlNext(false);
      }
      throw err;
    }
  }

  private publish(ball: Ball): void {
    this.published = ball.seq;
    this.options.onBall(ball);
  }

  /** Publishes balls that another server saved. */
  private async catchUp(): Promise<Ball | undefined> {
    if (this.published === null) return undefined;
    const missed = await getBallsSince(this.options.db, this.options.matchId, this.published);
    for (const ball of missed) this.publish(ball);
    return missed.at(-1);
  }

  private async load(): Promise<Position> {
    const { db, matchId } = this.options;
    // One statement, so all four values are from the same moment. With two queries,
    // a ball saved in between by another server looked like a different match.
    const { rows } = await db.query<{
      runId: number;
      seed: number | null;
      stored: number;
      lastSeq: number;
      lastBall: Ball | null;
    }>(
      `SELECT m.current_run_id AS "runId", r.seed,
              (SELECT count(*)::int FROM balls WHERE match_id = m.id AND run_id = m.current_run_id) AS stored,
              (SELECT COALESCE(max(seq), 0) FROM balls WHERE match_id = m.id) AS "lastSeq",
              (SELECT row_to_json(b) FROM (
                 SELECT ${BALL_COLUMNS} FROM balls
                 WHERE match_id = m.id AND run_id = m.current_run_id ORDER BY seq DESC LIMIT 1) b) AS "lastBall"
       FROM matches m LEFT JOIN match_runs r ON r.match_id = m.id AND r.run_id = m.current_run_id
       WHERE m.id = $1`,
      [matchId],
    );
    const row = rows[0];
    if (!row) throw new Error(`Match "${matchId}" does not exist. Run "npm run seed".`);

    if (this.published === null) this.published = row.lastSeq;
    else await this.catchUp();

    if (row.seed === null) {
      // First start ever. Run 1 is free unless it already has balls.
      return this.startRun(row.stored === 0 ? row.runId : row.runId + 1, row.lastSeq);
    }
    const plan = this.createPlan(row.seed, row.runId);
    if (row.lastBall && !sameDelivery(plan[row.stored - 1], row.lastBall)) {
      // The match rules changed in a new version. Do not mix two matches in one run.
      return this.startRun(row.runId + 1, row.lastSeq);
    }
    return { runId: row.runId, plan, next: row.stored, lastSeq: row.lastSeq };
  }

  private async startRun(runId: number, lastSeq: number): Promise<Position> {
    const { db, matchId } = this.options;
    const seed = randomInt(2 ** 31 - 1);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO match_runs (match_id, run_id, seed) VALUES ($1, $2, $3)', [
        matchId, runId, seed,
      ]);
      await client.query('UPDATE matches SET current_run_id = $2 WHERE id = $1', [matchId, runId]);
      await client.query('DELETE FROM balls WHERE match_id = $1 AND run_id <= $2', [
        matchId, runId - RUNS_TO_KEEP,
      ]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    return { runId, plan: this.createPlan(seed, runId), next: 0, lastSeq };
  }

  /** Saves the ball only if its run is still the current one. */
  private async save({ runId, plan, next, lastSeq }: Position): Promise<Ball> {
    const b = plan[next]!;
    const { rows } = await this.options.db.query<Ball>(
      `INSERT INTO balls (match_id, run_id, seq, innings, over, ball_in_over, batter, non_striker, bowler,
                          runs_bat, extras, extra_type, is_legal, is_wicket, wicket_type, player_out, commentary)
       SELECT id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17
       FROM matches WHERE id = $1 AND current_run_id = $2 FOR SHARE
       RETURNING ${BALL_COLUMNS}`,
      [
        this.options.matchId, runId, lastSeq + 1, b.innings, b.over, b.ballInOver, b.batter, b.nonStriker,
        b.bowler, b.runsBat, b.extras, b.extraType, b.isLegal, b.isWicket, b.wicketType, b.playerOut,
        this.options.commentary?.lineFor(runId, next, b) ?? null,
      ],
    );
    if (!rows[0]) throw new LostTurnError();
    return rows[0];
  }
}
