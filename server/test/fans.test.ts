import '../src/env.js';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { isAbusive } from '../src/chat/moderation.js';
import { SlidingRateLimit } from '../src/chat/rateLimit.js';
import { createPool, type Db } from '../src/db.js';
import { runMigrations, seedDemoMatch } from '../src/migrations.js';
import { getLeaderboard, scorePredictions } from '../src/predictions.js';
import { pointsFor } from '../src/scoring.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is missing. Set it in .env (use a separate database).');
if (url === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must not be the same as DATABASE_URL. Tests delete data.');
}

let db: Db;
let app: Express;
let published: { type: string }[];

beforeAll(async () => {
  db = createPool(url);
  await runMigrations(db);
});
beforeEach(async () => {
  await db.query('TRUNCATE users, matches, balls, predictions, chat_messages RESTART IDENTITY CASCADE');
  await seedDemoMatch(db);
  published = [];
  app = createApp({
    db,
    jwtSecret: 'test-secret-that-is-long-enough-123456',
    simulators: new Map(),
    publish: (_matchId, message) => published.push(message as { type: string }),
  });
});
afterAll(async () => {
  await db?.end();
});

async function newFan(name: string): Promise<string> {
  const res = await request(app)
    .post('/api/auth/signup')
    .send({ email: `${name}@example.com`, password: 'secret123', name });
  return res.body.token;
}
const send = (path: string, token: string | null, body: object) => {
  const req = request(app).post(`/api/matches/demo/${path}`).send(body);
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};
const predict = (token: string | null, over: number, bucket: string, innings = 1) =>
  send('predictions', token, { innings, over, bucket });

let seq = 0;
beforeEach(() => (seq = 0));
/** Bowls one legal ball for each number of runs. */
async function bowlOver(over: number, runs: number[], innings = 1, runId = 1) {
  for (const [i, run] of runs.entries()) {
    await db.query(
      `INSERT INTO balls (match_id, run_id, seq, innings, over, ball_in_over, batter, non_striker, bowler, runs_bat)
       VALUES ('demo', $1, $2, $3, $4, $5, 'A', 'B', 'C', $6)`,
      [runId, ++seq, innings, over, i + 1, run],
    );
  }
}

describe('predictions', () => {
  it('needs a login', async () => {
    expect((await predict(null, 1, '0-5')).status).toBe(401);
  });

  it('saves a prediction for an over that has not started', async () => {
    const fan = await newFan('asha');
    await bowlOver(0, [1]);
    const res = await predict(fan, 1, '6-10');
    expect(res.status).toBe(201);
    expect(res.body.prediction).toEqual({ runId: 1, innings: 1, over: 1, bucket: '6-10', points: null });
    const mine = await request(app)
      .get('/api/matches/demo/predictions/me')
      .set('Authorization', `Bearer ${fan}`);
    expect(mine.body.predictions).toEqual([res.body.prediction]);
  });

  it('is locked from the first ball of the over', async () => {
    const fan = await newFan('asha');
    await bowlOver(0, [1, 1, 1, 1, 1, 1]);
    await bowlOver(1, [4]);
    expect((await predict(fan, 0, '6-10')).status).toBe(409);
    const res = await predict(fan, 1, '6-10');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/locked/);
    expect((await predict(fan, 2, '6-10')).status).toBe(201);
    expect((await predict(fan, 0, '6-10', 2)).status).toBe(201);
  });

  it('locks the first innings once the second has started', async () => {
    const fan = await newFan('asha');
    await bowlOver(0, [1], 2);
    expect((await predict(fan, 19, '6-10', 1)).status).toBe(409);
  });

  it('allows one prediction per over, even when many arrive together', async () => {
    const fan = await newFan('asha');
    const results = await Promise.all(['0-5', '6-10', '11+', '0-5', '6-10'].map((b) => predict(fan, 3, b)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    const again = await predict(fan, 3, '11+');
    expect(again.body.error).toMatch(/already/);
  });

  it('lets a fan predict the same over again in the next run', async () => {
    const fan = await newFan('asha');
    expect((await predict(fan, 0, '0-5')).status).toBe(201);
    await db.query('UPDATE matches SET current_run_id = 2');
    expect((await predict(fan, 0, '0-5')).status).toBe(201);
  });

  it.each([
    [{ innings: 3, over: 1, bucket: '0-5' }],
    [{ innings: 1, over: 20, bucket: '0-5' }],
    [{ innings: 1, over: -1, bucket: '0-5' }],
    [{ innings: 1, over: 1.5, bucket: '0-5' }],
    [{ innings: 1, over: 1, bucket: '5-6' }],
    [{}],
  ])('rejects bad input %j', async (body) => {
    expect((await send('predictions', await newFan('asha'), body)).status).toBe(400);
  });
});

describe('scoring and leaderboard', () => {
  it('scores a finished over once and ranks the fans', async () => {
    const [asha, bilal, chitra] = [await newFan('asha'), await newFan('bilal'), await newFan('chitra')];
    await predict(chitra, 0, '0-5');
    await predict(bilal, 0, '11+');
    await predict(asha, 0, '6-10');
    await predict(asha, 1, '6-10');
    await bowlOver(0, [4, 0, 4, 0, 0, 0]); // 8 runs

    const over = { runId: 1, innings: 1, over: 0 };
    expect(await scorePredictions(db, 'demo', over)).toBe(3);
    expect(await scorePredictions(db, 'demo', over)).toBe(0);

    const res = await request(app).get('/api/matches/demo/leaderboard');
    const points = Object.fromEntries(
      res.body.leaderboard.map((r: { name: string; points: number }) => [r.name, r.points]),
    );
    expect(points).toEqual({
      asha: pointsFor('6-10', '6-10'),
      bilal: pointsFor('11+', '6-10'),
      chitra: pointsFor('0-5', '6-10'),
    });
    const { rows } = await db.query('SELECT points FROM predictions WHERE over = 1');
    expect(rows).toEqual([{ points: null }]);
  });

  it('gives equal points the same rank', async () => {
    const [asha, bilal] = [await newFan('asha'), await newFan('bilal')];
    await predict(asha, 0, '0-5');
    await predict(bilal, 0, '0-5');
    await bowlOver(0, [0, 0, 0, 0, 0, 0]);
    await scorePredictions(db, 'demo', { runId: 1, innings: 1, over: 0 });
    expect((await getLeaderboard(db, 'demo')).map((r) => r.rank)).toEqual([1, 1]);
  });

  it('scores an over that the end of the innings cut short, and overs missed by a crash', async () => {
    const fan = await newFan('asha');
    for (const over of [0, 1, 2]) await predict(fan, over, '0-5');
    await bowlOver(0, [1, 1, 1, 1, 1, 1]); // never scored: imagine a crash here
    await bowlOver(1, [0, 0]); // all out after two balls
    expect(await scorePredictions(db, 'demo', { runId: 1, innings: 1, over: 1 })).toBe(2);
    const { rows } = await db.query('SELECT over FROM predictions WHERE points IS NULL');
    expect(rows).toEqual([{ over: 2 }]);
  });

  it('is empty before anyone predicts', async () => {
    expect((await request(app).get('/api/matches/demo/leaderboard')).body).toEqual({ leaderboard: [] });
  });
});

describe('chat', () => {
  it('needs a login', async () => {
    expect((await send('chat', null, { text: 'hello' })).status).toBe(401);
  });

  it('saves a message and sends it to everyone', async () => {
    const res = await send('chat', await newFan('asha'), { text: '  What a shot!  ' });
    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({ id: 1, userId: 1, name: 'asha', text: 'What a shot!' });
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ type: 'chat', message: { text: 'What a shot!' } });
    const list = await request(app).get('/api/matches/demo/chat');
    expect(list.body.messages).toEqual([res.body.message]);
  });

  it('allows 5 messages in 10 seconds, for each fan separately', async () => {
    const [asha, bilal] = [await newFan('asha'), await newFan('bilal')];
    for (let i = 0; i < 5; i++) expect((await send('chat', asha, { text: `hi ${i}` })).status).toBe(201);
    const sixth = await send('chat', asha, { text: 'one more' });
    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);
    expect((await send('chat', bilal, { text: 'hi' })).status).toBe(201);
  });

  it('blocks abuse with 422 and never shows it to anyone', async () => {
    const res = await send('chat', await newFan('asha'), { text: 'you are a f.u.c.k.e.r' });
    expect(res.status).toBe(422);
    expect(published).toEqual([]);
    expect((await request(app).get('/api/matches/demo/chat')).body.messages).toEqual([]);
  });

  it('rejects empty and very long messages', async () => {
    const fan = await newFan('asha');
    expect((await send('chat', fan, { text: '   ' })).status).toBe(400);
    expect((await send('chat', fan, { text: 'a'.repeat(301) })).status).toBe(400);
    expect((await send('chat', fan, {})).status).toBe(400);
  });
});

describe('SlidingRateLimit', () => {
  it('counts any 10 seconds, not fixed blocks of 10 seconds', () => {
    let now = 9_000;
    const limit = new SlidingRateLimit(2, 10_000, () => now);
    expect(limit.hit('a')).toBe(0);
    expect(limit.hit('a')).toBe(0);
    now = 11_000;
    expect(limit.hit('a')).toBe(8);
    now = 19_001;
    expect(limit.hit('a')).toBe(0);
  });
});

describe('isAbusive', () => {
  it.each([
    'fuck you', 'FUUUCK this', 'f u c k', 'sh1t team', 'you b1tch', 'madarchod', 'tu ch*utiya hai chutiya',
    'teri maa ki', 'चूतिया', 'kill yourself', 'bsdk',
  ])('blocks "%s"', (text) => expect(isAbusive(text)).toBe(true));

  it.each([
    'What a six!', 'Kya shot mara hai bhai', 'First class innings', 'He should pass the ball',
    'Kal meri chutti hai', 'I am a big fan', 'Australia need 45 off 30', 'Dead ball!', 'जीतेगा इंडिया',
    'Shot of the day', 'That was a killer yorker', 'Cocktail party after the win', 'a b c d',
    'teri maa kaisi hai', 'MC Stan at the final', '500 rand ticket', 'kill the run rate',
  ])('allows "%s"', (text) => expect(isAbusive(text)).toBe(false));
});
