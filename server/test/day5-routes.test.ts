import '../src/env.js';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAiBudget } from '../src/ai/budget.js';
import { noAi, type Ai } from '../src/ai/gemini.js';
import { createApp } from '../src/app.js';
import { createPool, type Db } from '../src/db.js';
import { DEMO_USERS, runMigrations, seedDemoMatch, seedDemoUsers } from '../src/migrations.js';
import type { Delivery } from '../src/scorecard.js';
import { generateMatch, SQUADS } from '../src/simulator/engine.js';
import { Simulator } from '../src/simulator/simulator.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is missing. Set it in .env (use a separate database).');
if (url === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must not be the same as DATABASE_URL. Tests delete data.');
}

let db: Db;
beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = createPool(url);
  await runMigrations(db);
});
beforeEach(async () => {
  await db.query(
    'TRUNCATE users, matches, match_runs, balls, predictions, chat_messages, ai_usage, commentary_lines, innings_summaries RESTART IDENTITY CASCADE',
  );
  await seedDemoMatch(db);
});
afterAll(async () => {
  await db?.end();
});

const appWith = (ai: Ai = noAi, publish: (matchId: string, message: object) => void = () => {}): Express =>
  createApp({
    db,
    jwtSecret: 'test-secret-that-is-long-enough-123456',
    simulators: new Map([['demo', new Simulator({ db, matchId: 'demo', onBall: () => {} })]]),
    ai,
    publish,
  });

/** An AI that writes a valid, number-free summary and counts its calls. */
function summaryAi(reply?: object) {
  const inputs: string[] = [];
  const ai: Ai = async ({ input, schema }) => {
    inputs.push(input);
    const parsed = schema.safeParse(
      reply ?? {
        headline: 'The innings is complete and saved.',
        highlights: [
          'Runs were scored by the batting side.',
          'Wickets were taken by the bowling side.',
          'Boundaries were hit during the innings.',
        ],
      },
    );
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'unavailable' };
  };
  return { ai, inputs };
}

/** Saves deliveries as stored balls. Returns the next free seq. */
async function insertBalls(balls: Delivery[], runId: number, seqStart: number): Promise<number> {
  // Batch inserts: one query per ball times out against a remote database.
  const chunkSize = 50;
  for (let start = 0; start < balls.length; start += chunkSize) {
    const chunk = balls.slice(start, start + chunkSize);
    const values: string[] = [];
    const params: unknown[] = [];
    chunk.forEach((b, i) => {
      const base = i * 15;
      values.push(
        `('demo', $${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, ` +
          `$${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, ` +
          `$${base + 13}, $${base + 14}, $${base + 15})`,
      );
      params.push(
        runId, seqStart + start + i + 1, b.innings, b.over, b.ballInOver, b.batter, b.nonStriker,
        b.bowler, b.runsBat, b.extras, b.extraType, b.isLegal, b.isWicket, b.wicketType, b.playerOut,
      );
    });
    await db.query(
      `INSERT INTO balls (match_id, run_id, seq, innings, over, ball_in_over, batter, non_striker,
         bowler, runs_bat, extras, extra_type, is_legal, is_wicket, wicket_type, player_out)
       VALUES ${values.join(', ')}`,
      params,
    );
  }
  return seqStart + balls.length;
}

const plan = generateMatch(7, SQUADS.teamA, SQUADS.teamB);
const firstInnings = plan.filter((b) => b.innings === 1);
const secondInnings = plan.filter((b) => b.innings === 2);

describe('GET /summary', () => {
  it('is empty before an innings ends, then creates, persists and publishes once', async () => {
    const { ai, inputs } = summaryAi();
    const published: object[] = [];
    const app = appWith(ai, (_id, message) => published.push(message));

    expect((await request(app).get('/api/matches/demo/summary')).body).toEqual({ summaries: [] });
    let seq = await insertBalls(firstInnings.slice(0, 6), 1, 0);
    expect((await request(app).get('/api/matches/demo/summary')).body).toEqual({ summaries: [] });
    expect(inputs).toHaveLength(0);

    seq = await insertBalls(firstInnings.slice(6), 1, seq);
    const res = await request(app).get('/api/matches/demo/summary');
    expect(res.status).toBe(200);
    expect(res.body.summaries).toHaveLength(1);
    expect(res.body.summaries[0]).toMatchObject({
      runId: 1, innings: 1, team: 'India', source: 'ai',
      headline: 'The innings is complete and saved.',
    });
    expect(res.body.summaries[0].highlights).toHaveLength(3);
    expect(inputs).toHaveLength(1);
    expect(published).toEqual([{ type: 'summary', summary: res.body.summaries[0] }]);

    // Persisted, and a second request neither re-calls the AI nor re-publishes.
    const { rows } = await db.query('SELECT headline, source FROM innings_summaries');
    expect(rows).toEqual([{ headline: 'The innings is complete and saved.', source: 'ai' }]);
    const again = await request(app).get('/api/matches/demo/summary');
    expect(again.body).toEqual(res.body);
    expect(inputs).toHaveLength(1);
    expect(published).toHaveLength(1);

    // A fresh app (restart) serves the saved summary even with the AI down.
    const restarted = await request(appWith()).get('/api/matches/demo/summary');
    expect(restarted.body).toEqual(res.body);
    expect(seq).toBe(firstInnings.length);
  });

  it('falls back to the template when the AI invents a number or is down', async () => {
    await insertBalls(firstInnings, 1, 0);
    const lying = summaryAi({
      headline: 'India finish on 999/2 in 20.0 overs.',
      highlights: [
        'Runs were scored by the batting side.',
        'Wickets were taken by the bowling side.',
        'Boundaries were hit during the innings.',
      ],
    });
    const res = await request(appWith(lying.ai)).get('/api/matches/demo/summary');
    expect(res.body.summaries[0].source).toBe('template');
    expect(res.body.summaries[0].headline).toMatch(/^India (finish on|are all out for) \d+/);
    expect(res.body.summaries[0].highlights).toHaveLength(3);
    const { rows } = await db.query('SELECT source FROM innings_summaries');
    expect(rows).toEqual([{ source: 'template' }]);
  });

  it('serves a summary saved by someone else instead of overwriting it', async () => {
    await insertBalls(plan, 1, 0);
    // Another server already wrote innings 2 (the conflict case).
    await db.query(
      `INSERT INTO innings_summaries (match_id, run_id, innings, headline, highlights, source)
       VALUES ('demo', 1, 2, 'Saved earlier by another server.', $1::jsonb, 'template')`,
      [JSON.stringify(['One saved highlight here.', 'Two saved highlight here.', 'Three saved highlight here.'])],
    );
    const { ai, inputs } = summaryAi();
    const res = await request(appWith(ai)).get('/api/matches/demo/summary');
    expect(res.body.summaries).toHaveLength(2);
    expect(res.body.summaries[1]).toMatchObject({
      runId: 1, innings: 2, team: 'Australia', headline: 'Saved earlier by another server.',
    });
    expect(inputs).toHaveLength(1); // only innings 1 needed writing
    const { rows } = await db.query('SELECT count(*)::int AS n FROM innings_summaries');
    expect(rows[0].n).toBe(2);
  });

  it('includes the previous completed run as last match', async () => {
    let seq = await insertBalls(plan, 1, 0);
    const { ai } = summaryAi();
    const app = appWith(ai);
    expect((await request(app).get('/api/matches/demo/summary')).body.summaries).toHaveLength(2);

    // The match loops: run 2 starts (Australia bat first in even runs).
    await db.query("UPDATE matches SET current_run_id = 2 WHERE id = 'demo'");
    seq = await insertBalls(generateMatch(8, SQUADS.teamB, SQUADS.teamA).slice(0, 6), 2, seq);
    const res = await request(app).get('/api/matches/demo/summary');
    expect(res.body.summaries).toHaveLength(2);
    expect(res.body.summaries.map((s: { runId: number }) => s.runId)).toEqual([1, 1]);
    expect(res.body.summaries.map((s: { team: string }) => s.team)).toEqual(['India', 'Australia']);
    expect(seq).toBe(plan.length + 6);
  });

  it('404s for an unknown match', async () => {
    expect((await request(appWith()).get('/api/matches/nope/summary')).status).toBe(404);
  });
});

describe('summary AI budget', () => {
  it('has its own daily limit, separate from ask', async () => {
    expect(await useAiBudget(db, 'summary')).toBe(true);
    await db.query("UPDATE ai_usage SET calls = 39 WHERE feature = 'summary'");
    expect(await useAiBudget(db, 'summary')).toBe(true);
    expect(await useAiBudget(db, 'summary')).toBe(false);
    expect(await useAiBudget(db, 'ask')).toBe(true);
  });
});

describe('demo logins and simulate rate limit', () => {
  const login = (app: Express, email: string, password: string) =>
    request(app).post('/api/auth/login').send({ email, password });

  it('seeds demo fan and admin idempotently, never overwriting the real admin', async () => {
    await seedDemoUsers(db);
    await seedDemoUsers(db);
    const app = appWith();
    const [fan, admin] = DEMO_USERS;
    const fanLogin = await login(app, fan.email, fan.password);
    expect(fanLogin.status).toBe(200);
    expect(fanLogin.body.user).toMatchObject({ email: fan.email, role: 'fan' });
    const adminLogin = await login(app, admin.email, admin.password);
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user).toMatchObject({ email: admin.email, role: 'admin' });

    // If the real admin email ever equals the demo admin email, seeding
    // must leave that account alone.
    await db.query("UPDATE users SET password_hash = 'real-admin-hash' WHERE email = $1", [admin.email]);
    await seedDemoUsers(db, admin.email);
    const { rows } = await db.query('SELECT password_hash FROM users WHERE email = $1', [admin.email]);
    expect(rows[0].password_hash).toBe('real-admin-hash');
    const { rows: counts } = await db.query('SELECT count(*)::int AS n FROM users');
    expect(counts[0].n).toBe(2);
  });

  it('allows one simulate a second per admin, then 429', async () => {
    await seedDemoUsers(db);
    const app = appWith();
    const [fan, admin] = DEMO_USERS;
    const fanToken = (await login(app, fan.email, fan.password)).body.token as string;
    const adminToken = (await login(app, admin.email, admin.password)).body.token as string;
    const simulate = (token: string) =>
      request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${token}`);

    expect((await simulate(fanToken)).status).toBe(403);
    expect((await simulate(adminToken)).status).toBe(200);
    const second = await simulate(adminToken);
    expect(second.status).toBe(429);
    expect(second.headers['retry-after']).toBeDefined();
  });
});
