import '../src/env.js';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { getBallsSince } from '../src/balls.js';
import { createPool, type Db } from '../src/db.js';
import { Hub } from '../src/hub.js';
import { runMigrations, seedDemoMatch } from '../src/migrations.js';
import { buildScorecard, type Ball, type Delivery } from '../src/scorecard.js';
import { generateMatch, SQUADS } from '../src/simulator/engine.js';
import { Simulator } from '../src/simulator/simulator.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is missing. Set it in .env (use a separate database).');
if (url === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must not be the same as DATABASE_URL. Tests delete data.');
}

let db: Db;
let server: Server;
let hub: Hub;
let simulator: Simulator;
let sockets: WebSocket[] = [];

const newSimulator = (createPlan?: (seed: number, runId: number) => Delivery[]) =>
  new Simulator({ db, matchId: 'demo', onBall: (ball) => hub.broadcast('demo', ball), createPlan });

beforeAll(async () => {
  db = createPool(url);
  await runMigrations(db);
});
beforeEach(async () => {
  await db.query('TRUNCATE users, matches, match_runs, balls, predictions, chat_messages RESTART IDENTITY CASCADE');
  await seedDemoMatch(db);
  hub = new Hub(db);
  simulator = newSimulator();
  server = createServer();
  hub.attach(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
});
afterEach(async () => {
  await simulator.stop();
  sockets.forEach((ws) => ws.terminate());
  sockets = [];
  hub.close();
  await new Promise((resolve) => server.close(resolve));
});
afterAll(async () => {
  await db?.end();
});

const address = (query: string) => `ws://localhost:${(server.address() as AddressInfo).port}${query}`;

async function join(since?: number) {
  const seqs: number[] = [];
  const balls: Ball[] = [];
  const ws = new WebSocket(address(`/ws?matchId=demo${since === undefined ? '' : `&since=${since}`}`));
  sockets.push(ws);
  ws.on('message', (data) => {
    const ball = JSON.parse(String(data)) as Ball;
    seqs.push(ball.seq);
    balls.push(ball);
  });
  await new Promise((resolve, reject) => ws.on('open', resolve).on('error', reject));
  return { ws, seqs, balls };
}

const refusedWith = (query: string) =>
  new Promise<number | undefined>((resolve) => {
    const ws = new WebSocket(address(query));
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
    ws.on('error', () => {});
  });

const eventually = (check: () => void) => vi.waitFor(check, { timeout: 15_000, interval: 20 });

describe('simulator', () => {
  it('saves balls with seq 1, 2, 3 and continues after a restart', async () => {
    for (let i = 0; i < 3; i++) await simulator.bowl();
    const restarted = newSimulator();
    for (let i = 0; i < 2; i++) await restarted.bowl();
    const balls = await getBallsSince(db, 'demo', 0);
    expect(balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(balls.map((b) => b.runId))).toEqual(new Set([1]));

    // Same match as if it had never stopped.
    const { rows } = await db.query<{ seed: number }>('SELECT seed FROM match_runs');
    expect(balls).toMatchObject(generateMatch(rows[0]!.seed, SQUADS.teamA, SQUADS.teamB).slice(0, 5));
  });

  it('starts a new run when a match ends, and seq keeps growing', async () => {
    const short = newSimulator((seed) => generateMatch(seed, SQUADS.teamA, SQUADS.teamB).slice(0, 2));
    for (let i = 0; i < 5; i++) await short.bowl();
    const balls = await getBallsSince(db, 'demo', 0);
    expect(balls.map((b) => [b.seq, b.runId])).toEqual([[1, 1], [2, 1], [3, 2], [4, 2], [5, 3]]);
  });

  it('two servers never save the same ball twice, and both show every ball', async () => {
    const seen: number[][] = [[], []];
    const servers = seen.map((list) => new Simulator({ db, matchId: 'demo', onBall: (b) => list.push(b.seq) }));
    await servers[0]!.bowl();
    await servers[1]!.bowl();
    for (let i = 0; i < 4; i++) await Promise.allSettled(servers.map((s) => s.bowl()));
    await servers[0]!.bowl();
    const stored = (await getBallsSince(db, 'demo', 0)).map((b) => b.seq);
    expect(stored).toEqual(stored.map((_, i) => i + 1));
    expect(seen[0]).toEqual(stored);
    expect(seen[1]).toEqual(stored.slice(1, 1 + seen[1]!.length));
  });

  it('a server that starts while another one bowls joins the same run', async () => {
    let bowling = true;
    const busy = (async () => {
      while (bowling) await simulator.bowl().catch(() => {});
    })();
    for (let i = 0; i < 8; i++) await newSimulator().bowl().catch(() => {});
    bowling = false;
    await busy;
    const { rows } = await db.query('SELECT run_id FROM match_runs');
    const balls = await getBallsSince(db, 'demo', 0);
    // More than one run is right only if the first match was really finished.
    const finished = buildScorecard(balls.filter((b) => b.runId === 1)).result !== null;
    expect(rows.length === 1 || finished).toBe(true);
  }, 60_000);

  it('a server that missed the start of a new run stops bowling the old one', async () => {
    await simulator.bowl();
    await simulator.bowl();
    await db.query("INSERT INTO match_runs (match_id, run_id, seed) VALUES ('demo', 2, 99)");
    await db.query('UPDATE matches SET current_run_id = 2');
    expect(await simulator.bowl()).toMatchObject({ runId: 2, seq: 3, innings: 1, over: 0, ballInOver: 1 });
  });

  it('reports the end of every over, also when the match ends early', async () => {
    const overs: string[] = [];
    const short = new Simulator({
      db,
      matchId: 'demo',
      onBall: () => {},
      onOverEnd: (o) => overs.push(`${o.runId}/${o.innings}/${o.over}`),
      createPlan: (seed) => {
        const all = generateMatch(seed, SQUADS.teamA, SQUADS.teamB);
        return [...all.filter((b) => b.innings === 1 && b.over < 2), ...all.filter((b) => b.innings === 2).slice(0, 2)];
      },
    });
    while (!overs.includes('1/2/0')) await short.bowl();
    expect(overs).toEqual(['1/1/0', '1/1/1', '1/2/0']);
  });

  it('never sends the seed to a client', async () => {
    expect(await simulator.bowl()).not.toHaveProperty('seed');
  });

  it('bowls on its own after start', async () => {
    const fan = await join(0);
    simulator.start();
    await eventually(() => expect(fan.seqs.length).toBeGreaterThanOrEqual(2));
  });
});

describe('idle match', () => {
  it('waits when nobody watches, and continues when someone comes back', async () => {
    const idle = new Simulator({
      db, matchId: 'demo', onBall: () => {}, intervalMs: 20, idleAfterMs: 200,
    });
    const count = async () => (await getBallsSince(db, 'demo', 0)).length;
    idle.start();
    await vi.waitFor(async () => expect(await count()).toBeGreaterThan(0), { timeout: 10_000 });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const paused = await count();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await count()).toBe(paused);
    idle.touch();
    await vi.waitFor(async () => expect(await count()).toBeGreaterThan(paused), { timeout: 10_000 });
    await idle.stop();
  });
});

describe('websocket', () => {
  it('sends every ball to 50 fans', async () => {
    const fans = await Promise.all(Array.from({ length: 50 }, () => join(0)));
    for (let i = 0; i < 3; i++) await simulator.bowl();
    await eventually(() => fans.forEach((fan) => expect(fan.seqs).toEqual([1, 2, 3])));
    expect(fans[0]!.balls[0]).toMatchObject({ type: 'ball', seq: 1 });
  });

  it('replays missed balls in order after a reconnect', async () => {
    const before = await join(0);
    await simulator.bowl();
    await simulator.bowl();
    await eventually(() => expect(before.seqs).toEqual([1, 2]));
    before.ws.terminate();
    for (let i = 0; i < 3; i++) await simulator.bowl();
    const after = await join(2);
    await simulator.bowl();
    await eventually(() => expect(after.seqs).toEqual([3, 4, 5, 6]));
  });

  it('loses nothing when balls are bowled during the replay', async () => {
    for (let i = 0; i < 3; i++) await simulator.bowl();
    const bowling = (async () => {
      for (let i = 0; i < 12; i++) await simulator.bowl();
    })();
    const fans = await Promise.all(Array.from({ length: 20 }, () => join(1)));
    await bowling;
    const expected = Array.from({ length: 14 }, (_, i) => i + 2);
    await eventually(() => fans.forEach((fan) => expect(fan.seqs).toEqual(expected)));
  });

  it('sends live balls only when since is missing', async () => {
    await simulator.bowl();
    const fan = await join();
    await simulator.bowl();
    await eventually(() => expect(fan.seqs).toEqual([2]));
  });

  it('still sends live balls when since is from the future', async () => {
    await simulator.bowl();
    const fan = await join(9999);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await simulator.bowl();
    await eventually(() => expect(fan.seqs).toEqual([2]));
  });

  it('sends chat and leaderboard messages to fans of that match only', async () => {
    const fan = await join();
    const received: unknown[] = [];
    fan.ws.on('message', (data) => received.push(JSON.parse(String(data))));
    hub.publish('other', { type: 'chat', message: 'not for this match' });
    hub.publish('demo', { type: 'chat', message: 'hello' });
    await eventually(() => expect(received).toEqual([{ type: 'chat', message: 'hello' }]));
  });

  it('refuses bad addresses', async () => {
    expect(await refusedWith('/ws?matchId=nope&since=0')).toBe(404);
    expect(await refusedWith('/ws?since=0')).toBe(400);
    expect(await refusedWith('/ws?matchId=demo&since=abc')).toBe(400);
    expect(await refusedWith('/other?matchId=demo')).toBe(404);
  });
});
