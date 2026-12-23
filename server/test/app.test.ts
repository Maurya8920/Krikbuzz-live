import '../src/env.js';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createPool, type Db } from '../src/db.js';
import { runMigrations, seedDemoMatch } from '../src/migrations.js';
import { Simulator } from '../src/simulator/simulator.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is missing. Set it in .env (use a separate database).');
if (url === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must not be the same as DATABASE_URL. Tests delete data.');
}

let db: Db;
let app: Express;
const fan = { email: 'fan@example.com', password: 'secret123', name: 'Fan' };

beforeAll(async () => {
  db = createPool(url);
  await runMigrations(db);
});
beforeEach(async () => {
  await db.query('TRUNCATE users, matches, balls, predictions, chat_messages RESTART IDENTITY CASCADE');
  await seedDemoMatch(db);
  const simulator = new Simulator({ db, matchId: 'demo', onBall: () => {} }); // not started
  // A new app each time, so rate limits start fresh.
  app = createApp({
    db,
    jwtSecret: 'test-secret-that-is-long-enough-123456',
    simulators: new Map([['demo', simulator]]),
  });
});
afterAll(async () => {
  await db?.end();
});

const signup = (body: object = fan) => request(app).post('/api/auth/signup').send(body);
const login = (body: object) => request(app).post('/api/auth/login').send(body);
const simulate = (token?: string) => {
  const req = request(app).post('/api/matches/demo/simulate');
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

async function addBall(seq: number, extra: { extraType?: string; isLegal?: boolean } = {}) {
  await db.query(
    `INSERT INTO balls (match_id, run_id, seq, innings, over, ball_in_over, batter, non_striker,
       bowler, extra_type, is_legal) VALUES ('demo', 1, $1::int, 1, 0, $1::int, 'A', 'B', 'C', $2, $3)`,
    [seq, extra.extraType ?? null, extra.isLegal ?? true],
  );
}

describe('health', () => {
  it('returns ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('auth', () => {
  it('signs up a fan and never returns the password hash', async () => {
    const res = await signup({ ...fan, email: ' Fan@Example.com ' });
    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toEqual({ id: 1, email: 'fan@example.com', name: 'Fan', role: 'fan' });
    const { rows } = await db.query('SELECT password_hash FROM users');
    expect(rows[0].password_hash).toMatch(/^\$2/);
  });

  it('ignores a role sent by the client', async () => {
    const res = await signup({ ...fan, role: 'admin' });
    expect(res.body.user.role).toBe('fan');
    expect((await simulate(res.body.token)).status).toBe(403);
  });

  it('rejects a duplicate email in any letter case', async () => {
    await signup();
    expect((await signup({ ...fan, email: 'FAN@example.com' })).status).toBe(409);
  });

  it('creates only one user when the same signup is sent twice at once', async () => {
    const results = await Promise.all([signup(), signup()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it.each([
    ['bad email', { ...fan, email: 'nope' }],
    ['short password', { ...fan, password: '123' }],
    ['missing name', { email: fan.email, password: fan.password }],
    ['empty body', {}],
  ])('rejects invalid signup: %s', async (_name, body) => {
    const res = await signup(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual(expect.any(String));
  });

  it('returns 400 for broken JSON', async () => {
    const res = await request(app).post('/api/auth/login').type('json').send('{bad');
    expect(res.status).toBe(400);
  });

  it('logs in', async () => {
    await signup();
    const res = await login({ email: fan.email, password: fan.password });
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).not.toHaveProperty('password_hash');
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    await signup();
    const wrong = await login({ email: fan.email, password: 'wrong-one' });
    const unknown = await login({ email: 'nobody@example.com', password: 'wrong-one' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  it('blocks password guessing after 10 failures', async () => {
    await signup();
    for (let i = 0; i < 10; i++) {
      expect((await login({ email: fan.email, password: 'wrong-one' })).status).toBe(401);
    }
    expect((await login({ email: fan.email, password: 'wrong-one' })).status).toBe(429);
  });

  it('lets 50 fans sign up from one IP', async () => {
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) => signup({ ...fan, email: `fan${i}@example.com` })),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
  });
});

describe('matches', () => {
  it('lists the demo match', async () => {
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.matches).toEqual([
      { id: 'demo', teamA: 'India', teamB: 'Australia', status: 'live', runId: 1, runSince: 0 },
    ]);
  });

  it('returns every ball after since, in order', async () => {
    expect((await request(app).get('/api/matches/demo/balls')).body).toEqual({ balls: [] });
    await addBall(3);
    await addBall(1);
    await addBall(2, { extraType: 'wide', isLegal: false });
    const res = await request(app).get('/api/matches/demo/balls?since=1');
    expect(res.body.balls.map((b: { seq: number }) => b.seq)).toEqual([2, 3]);
    expect(res.body.balls[0]).toMatchObject({ type: 'ball', extraType: 'wide', isLegal: false });
  });

  it('database refuses a repeated seq and a legal wide', async () => {
    await addBall(1);
    await expect(addBall(1)).rejects.toThrow(/unique/);
    await expect(addBall(2, { extraType: 'wide', isLegal: true })).rejects.toThrow(/check/);
  });

  it('returns a scorecard of the current run', async () => {
    await addBall(1);
    await addBall(2, { extraType: 'wide', isLegal: false });
    const res = await request(app).get('/api/matches/demo/scorecard');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ lastSeq: 2, target: null, result: null });
    expect(res.body.innings[0]).toMatchObject({ legalBalls: 1, overs: '0.1' });
  });

  it('handles a bad since and an unknown match', async () => {
    expect((await request(app).get('/api/matches/demo/balls?since=abc')).status).toBe(400);
    expect((await request(app).get('/api/matches/nope/balls')).status).toBe(404);
  });
});

describe('simulate access', () => {
  it('is 401 without a token or with a fake one', async () => {
    expect((await simulate()).status).toBe(401);
    expect((await simulate('fake.token.here')).status).toBe(401);
  });

  it('is 403 for a fan, bowls a ball for an admin, and is 403 again after demotion', async () => {
    const { token } = (await signup()).body;
    expect((await simulate(token)).status).toBe(403);
    await db.query("UPDATE users SET role = 'admin'");
    const res = await simulate(token);
    expect(res.status).toBe(200);
    expect(res.body.ball).toMatchObject({ type: 'ball', seq: 1, innings: 1, over: 0, ballInOver: 1 });
    await db.query("UPDATE users SET role = 'fan'");
    expect((await simulate(token)).status).toBe(403);
  });
});
