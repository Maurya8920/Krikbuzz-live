import '../src/env.js';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { answerFromData, REFUSAL, sortByKeywords, type AskQuery } from '../src/ai/ask.js';
import { useAiBudget } from '../src/ai/budget.js';
import { ballKind, CommentaryWriter, isFaithful, plainLine } from '../src/ai/commentary.js';
import { createGemini, noAi, type Ai } from '../src/ai/gemini.js';
import { createApp } from '../src/app.js';
import { createPool, type Db } from '../src/db.js';
import { runMigrations, seedDemoMatch } from '../src/migrations.js';
import type { Ball, Delivery } from '../src/scorecard.js';
import { generateMatch, SQUADS } from '../src/simulator/engine.js';
import { Simulator } from '../src/simulator/simulator.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is missing. Set it in .env (use a separate database).');
if (url === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must not be the same as DATABASE_URL. Tests delete data.');
}

const match = { teamA: 'India', teamB: 'Australia' };
const [ASHA, ROHAN, KABIR] = SQUADS.teamA as [string, string, string];
const [, , , , , REID, FENWICK] = SQUADS.teamB as string[];

let seq = 0;
const ball = (changes: Partial<Ball> = {}): Ball => ({
  type: 'ball', seq: ++seq, runId: 1, innings: 1, over: 0, ballInOver: 1, batter: ASHA, nonStriker: ROHAN,
  bowler: REID!, runsBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null,
  playerOut: null, commentary: null, createdAt: '', ...changes,
});
const wicket = (wicketType: Delivery['wicketType']) => ball({ isWicket: true, wicketType, playerOut: ASHA });

/** An AI that always gives the same answer and remembers what it was asked. */
function fakeAi(reply: unknown | ((input: string) => unknown)) {
  const inputs: string[] = [];
  const ai: Ai = async ({ input, schema }) => {
    inputs.push(input);
    const parsed = schema.safeParse(typeof reply === 'function' ? reply(input) : reply);
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'unavailable' };
  };
  return { ai, inputs };
}

let db: Db;
beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = createPool(url);
  await runMigrations(db);
});
beforeEach(async () => {
  await db.query(
    'TRUNCATE users, matches, match_runs, balls, predictions, chat_messages, ai_usage, commentary_lines RESTART IDENTITY CASCADE',
  );
  await seedDemoMatch(db);
});
afterAll(async () => {
  await db?.end();
});

describe('gemini client', () => {
  let server: Server | undefined;
  const calls: { url: string; key: unknown; body: any }[] = [];
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
    calls.length = 0;
  });

  async function gemini(respond: (n: number) => [number, unknown] | null, allow?: () => Promise<boolean>) {
    const handler: RequestListener = (req, res) => {
      let data = '';
      req.on('data', (chunk) => (data += chunk));
      req.on('end', () => {
        calls.push({ url: req.url!, key: req.headers['x-goog-api-key'], body: JSON.parse(data) });
        const answer = respond(calls.length);
        if (answer) res.writeHead(answer[0]).end(JSON.stringify(answer[1]));
      });
    };
    server = createServer(handler);
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    return createGemini({ apiKey: 'secret', baseUrl: `http://localhost:${(server.address() as AddressInfo).port}`, allow });
  }
  const text = (value: string) => ({ candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: value }] } }] });
  const ask = { feature: 'ask' as const, instructions: 'Do it', input: 'hi', schema: z.object({ a: z.number() }), timeoutMs: 2000 };

  it('returns checked JSON and sends the key in a header', async () => {
    const ai = await gemini(() => [200, text('```json\n{"a":1}\n```')]);
    expect(await ai(ask)).toEqual({ ok: true, value: { a: 1 } });
    expect(calls[0]).toMatchObject({ url: '/models/gemini-3.5-flash-lite:generateContent', key: 'secret' });
    expect(calls[0]!.body.contents[0].parts[0].text).toBe('hi');
  });

  it('uses the second model when the first is over its limit, and lets the first one rest', async () => {
    const ai = await gemini((n) => (n === 1 ? [429, {}] : [200, text('{"a":2}')]));
    expect(await ai(ask)).toEqual({ ok: true, value: { a: 2 } });
    await ai(ask);
    expect(calls.map((c) => c.url.includes('3.5'))).toEqual([true, false, false]);
  });

  it('tries again without settings after a 400', async () => {
    const ai = await gemini((n) => (n === 1 ? [400, {}] : [200, text('{"a":3}')]));
    expect(await ai(ask)).toEqual({ ok: true, value: { a: 3 } });
    expect(calls[1]!.body.generationConfig).toBeUndefined();
  });

  it('says blocked when the provider refuses the text', async () => {
    const ai = await gemini(() => [200, { promptFeedback: { blockReason: 'SAFETY' } }]);
    expect(await ai(ask)).toEqual({ ok: false, reason: 'blocked' });
  });

  it('never throws: wrong shape, server error, no answer in time, no budget', async () => {
    expect(await (await gemini(() => [200, text('{"b":1}')]))(ask)).toEqual({ ok: false, reason: 'unavailable' });
    server!.close();
    expect(await (await gemini(() => [500, {}]))(ask)).toEqual({ ok: false, reason: 'unavailable' });
    server!.close();
    expect(await (await gemini(() => null))({ ...ask, timeoutMs: 150 })).toEqual({ ok: false, reason: 'unavailable' });
    server!.closeAllConnections();
    server!.close();
    calls.length = 0;
    expect(await (await gemini(() => [200, text('{"a":1}')], async () => false))(ask)).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });
});

describe('daily budget', () => {
  it('stops at the limit, for each feature separately', async () => {
    expect(await useAiBudget(db, 'ask')).toBe(true);
    await db.query('UPDATE ai_usage SET calls = 199');
    expect(await useAiBudget(db, 'ask')).toBe(true);
    expect(await useAiBudget(db, 'ask')).toBe(false);
    expect(await useAiBudget(db, 'moderation')).toBe(true);
  });
});

describe('commentary check', () => {
  it.each([
    [`What a hit! ${ASHA} clears the rope for a maximum.`, ball({ runsBat: 6 })],
    [`${ASHA} takes a quick single off ${REID}.`, ball({ runsBat: 1 })],
    [`${REID} wins this battle and ${ASHA} is gone, bowled!`, wicket('bowled')],
  ])('allows "%s"', (line, b) => expect(isFaithful(line, b)).toBe(true));

  it.each([
    ['wrong runs', `${ASHA} smashes a huge six off ${REID}!`, ball({ runsBat: 4 })],
    ['a wicket that did not happen', `${REID} strikes and ${ASHA} is gone!`, ball()],
    ['the wrong kind of wicket', `${ASHA} is caught off ${REID}!`, wicket('lbw')],
    ['an invented shot', `${ASHA} drives beautifully for four off ${REID}.`, ball({ runsBat: 4 })],
    ['a player who was not there', `${ASHA} finds the boundary, and Rathore smiles.`, ball({ runsBat: 4 })],
    ['a digit', `${ASHA} moves to 45 with another boundary.`, ball({ runsBat: 4 })],
    ['nobody named', 'That is a lovely boundary for the batting team.', ball({ runsBat: 4 })],
  ])('rejects %s', (_why, line, b) => expect(isFaithful(line, b)).toBe(false));

  it('has a plain line for every ball of 50 matches that passes the same check', () => {
    for (let seed = 0; seed < 50; seed++) {
      for (const b of generateMatch(seed, SQUADS.teamA, SQUADS.teamB)) {
        const line = plainLine(b);
        expect(line).not.toMatch(/undefined|\{|\d/);
        // "takes a bye" is fine for four byes too, so only the others must pass.
        if (b.extraType !== 'bye' && b.extraType !== 'legbye') expect([line, isFaithful(line, b)]).toEqual([line, true]);
      }
    }
  });
});

describe('CommentaryWriter', () => {
  const plan = generateMatch(5, SQUADS.teamA, SQUADS.teamB);
  const writeAll = (input: string) => ({
    lines: (JSON.parse(input) as { id: number; batter: string }[]).map(({ id, batter }) => ({
      id,
      line: `Watch closely now, it is ${batter} in the middle.`,
    })),
  });

  it('prepares this over and the next with one call, in mixed order, without the plan', async () => {
    const { ai, inputs } = fakeAi(writeAll);
    const writer = new CommentaryWriter(db, ai);
    for (let i = 0; i < 3; i++) await writer.prepare(1, plan, i);
    expect(inputs).toHaveLength(1);
    const sent = JSON.parse(inputs[0]!) as object[];
    expect(sent).toHaveLength(plan.filter((b) => b.innings === 1 && b.over < 2).length);
    expect(Object.keys(sent[0]!)).toEqual(['id', 'batter', 'bowler', 'result']);
    expect(writer.lineFor(1, 0, plan[0]!)).toBe(`Watch closely now, it is ${plan[0]!.batter} in the middle.`);
    await writer.prepare(1, plan, plan.findIndex((b) => b.over === 1));
    expect(inputs).toHaveLength(2);
  });

  it('uses saved AI lines with the right names when the AI is not available', async () => {
    await new CommentaryWriter(db, fakeAi(writeAll).ai).prepare(1, plan, 0);
    const later = new CommentaryWriter(db, noAi);
    await later.load();
    const same = { ...plan[0]!, batter: KABIR };
    expect(later.lineFor(9, 0, same)).toBe(`Watch closely now, it is ${KABIR} in the middle.`);
  });

  it('falls back to a plain line, and does not call the AI when nobody watches', async () => {
    const { ai, inputs } = fakeAi(writeAll);
    const writer = new CommentaryWriter(db, ai, () => false);
    await writer.prepare(1, plan, 0);
    expect(inputs).toHaveLength(0);
    expect(writer.lineFor(1, 0, plan[0]!)).toBe(plainLine(plan[0]!));
  });

  it('never makes a ball wait for a slow AI', async () => {
    const slow: Ai = () => new Promise(() => {});
    const simulator = new Simulator({
      db, matchId: 'demo', onBall: () => {}, commentary: new CommentaryWriter(db, slow),
    });
    const bowled = await simulator.bowl();
    expect(bowled.commentary).toBe(plainLine(bowled));
  });
});

describe('Ask the match', () => {
  // India 16/1 after 1.1 overs: Aarav 10 (4), Rohan 5 (2) out, Kabir 0 (0), 1 wide.
  const balls = () => {
    seq = 0;
    return [
      ball({ runsBat: 6 }), ball({ runsBat: 4 }), ball({ extraType: 'wide', isLegal: false, extras: 1 }), ball(), ball(),
      ball({ batter: ROHAN, nonStriker: ASHA, runsBat: 4 }), ball({ batter: ROHAN, nonStriker: ASHA, runsBat: 1 }),
      ball({ over: 1, bowler: FENWICK!, batter: ROHAN, nonStriker: ASHA, isWicket: true, wicketType: 'bowled', playerOut: ROHAN }),
    ];
  };
  const answer = (query: Partial<AskQuery>) => answerFromData({ topic: 'unknown', ...query }, match, balls());

  it.each<[Partial<AskQuery>, string]>([
    [{ topic: 'top_scorer' }, `${ASHA} is the top scorer with 10 runs from 4 balls.`],
    [{ topic: 'top_wicket_taker' }, `${FENWICK} has the most wickets: 1 for 0 in 0.1 overs.`],
    [{ topic: 'score' }, 'India 16/1 in 1.1 overs.'],
    [{ topic: 'score', team: 'Australia' }, 'Australia have not batted yet.'],
    [{ topic: 'target' }, 'There is no target yet. India 16/1 in 1.1 overs, and the first innings is still on.'],
    [{ topic: 'result' }, 'The match is not over yet. India 16/1 in 1.1 overs.'],
    [{ topic: 'extras' }, 'India got 1 extra, including 1 wide and 0 no-balls.'],
    [{ topic: 'boundaries' }, 'India have hit 2 fours and 1 six.'],
    [{ topic: 'most_sixes' }, `${ASHA} has hit the most: 1 six.`],
    [{ topic: 'most_fours' }, `${ASHA} and ${ROHAN} have hit 1 four each.`],
    [{ topic: 'last_wicket' }, `${ROHAN} was the last to get out, b ${FENWICK}, for 5 from 3 balls.`],
    [{ topic: 'over_runs', over: 1 }, `India made 16 runs in over 1. ${REID} bowled it.`],
    [{ topic: 'over_runs' }, `India have made 0 runs in over 2 so far. ${FENWICK} is bowling.`],
    [{ topic: 'over_runs', over: 9 }, "Over 9 of India's innings has not been bowled."],
    [{ topic: 'best_over' }, `The biggest over is over 1 of India's innings: 16 runs, bowled by ${REID}.`],
    [{ topic: 'batting_now' }, `${ASHA} (10 from 4) is batting for India.`],
    [{ topic: 'player', player: 'iyer' }, `${ROHAN} made 5 runs from 3 balls, with 1 four (b ${FENWICK}).`],
    [{ topic: 'player', player: KABIR }, `${KABIR} is in the match but has not batted or bowled yet.`],
    [{ topic: 'player', player: 'Virat Kohli' }, 'That player is not in this match, so I have no data about them.'],
    [{ topic: 'player', player: 'Rohit Iyer' }, 'That player is not in this match, so I have no data about them.'],
    [{ topic: 'unknown' }, REFUSAL],
  ])('answers %j', (query, expected) => expect(answer(query)).toBe(expected));

  it('answers a chase and a finished match', () => {
    const matchBalls = generateMatch(3, SQUADS.teamA, SQUADS.teamB).map((b, i) => ({ ...ball(), ...b, seq: i + 1 }));
    const start = matchBalls.findIndex((b) => b.innings === 2);
    const first = matchBalls.slice(0, start).reduce((n, b) => n + b.runsBat + b.extras, 0);
    expect(answerFromData({ topic: 'target' }, match, matchBalls.slice(0, start))).toBe(
      `The target is ${first + 1}. Australia need ${first + 1} runs from 120 balls, ${((first + 1) / 20).toFixed(2)} an over.`,
    );
    expect(answerFromData({ topic: 'result' }, match, matchBalls)).toMatch(/won by|tied/);
  });

  it('works before the first ball', () => {
    expect(answerFromData({ topic: 'score' }, match, [])).toMatch(/No ball/);
  });

  it.each([
    ['Who is the top scorer?', 'top_scorer'],
    ['sabse zyada run kisne banaye', 'top_scorer'],
    ['Who has taken the most wickets?', 'top_wicket_taker'],
    ["What's the score?", 'score'],
    ['How many runs does India need to win?', 'target'],
    ['How many runs in over 5?', 'over_runs'],
    ['How many runs has Kabir made?', 'player'],
    ['Who will win this match?', 'unknown'],
    ["What is Kohli's career average?", 'unknown'],
    ['What is the capital of France?', 'unknown'],
  ])('understands "%s" without AI', (question, topic) => {
    expect(sortByKeywords(question, match).topic).toBe(topic);
  });
});

describe('AI routes', () => {
  const appWith = (ai?: Ai): Express =>
    createApp({ db, jwtSecret: 'test-secret-that-is-long-enough-123456', simulators: new Map(), ai });
  const ask = (app: Express, body: object) => request(app).post('/api/matches/demo/ask').send(body);

  it('answers from the database, not from what the AI says', async () => {
    const { ai, inputs } = fakeAi({ topic: 'top_scorer', player: null, team: null, over: null, answer: 'Kohli, 500' });
    const simulator = new Simulator({ db, matchId: 'demo', onBall: () => {} });
    for (let i = 0; i < 6; i++) await simulator.bowl();
    const app = appWith(ai);
    const res = await ask(app, { question: 'Who is the top scorer?' });
    expect(res.status).toBe(200);
    expect(res.body.answer).toMatch(/top scorer|share the lead|Nobody/);
    expect(res.body.answer).not.toMatch(/Kohli|500/);
    await ask(app, { question: 'who is the top scorer' });
    expect(inputs).toHaveLength(1);
  });

  it('works without AI, refuses what it cannot know, and checks the input', async () => {
    const app = appWith();
    expect((await ask(app, { question: 'What is the weather?' })).body).toEqual({ answer: REFUSAL });
    expect((await ask(app, { question: '  ' })).status).toBe(400);
    expect((await ask(app, { question: 'a'.repeat(201) })).status).toBe(400);
    expect((await request(app).post('/api/matches/nope/ask').send({ question: 'score' })).status).toBe(404);
  });

  it('limits questions to 20 a minute', async () => {
    const app = appWith();
    const results = await Promise.all(Array.from({ length: 21 }, () => ask(app, { question: 'score' })));
    expect(results.filter((r) => r.status === 429)).toHaveLength(1);
  });

  it('blocks chat that only the AI finds abusive, and allows chat when the AI is down', async () => {
    const chat = async (app: Express, name: string, text: string) => {
      const user = await request(app)
        .post('/api/auth/signup')
        .send({ email: `${name}@example.com`, password: 'secret123', name });
      return request(app).post('/api/matches/demo/chat').set('Authorization', `Bearer ${user.body.token}`).send({ text });
    };
    const { ai, inputs } = fakeAi((input: string) => ({ abusive: input.includes('worthless') }));
    expect((await chat(appWith(ai), 'asha', 'you are worthless')).status).toBe(422);
    expect((await chat(appWith(ai), 'bilal', 'great over!')).status).toBe(201);
    expect((await chat(appWith(ai), 'chitra', 'fuck')).status).toBe(422);
    expect(inputs).toEqual(['you are worthless', 'great over!']); // the word filter stopped the third
    expect((await chat(appWith(), 'dev', 'hello all')).status).toBe(201);
    const blocked: Ai = async () => ({ ok: false, reason: 'blocked' });
    expect((await chat(appWith(blocked), 'esha', 'something vile')).status).toBe(422);
  });
});

it('gives balls of the same kind the same key', () => {
  expect(ballKind(ball({ runsBat: 4 }))).toBe('4 off the bat');
  expect(ballKind(wicket('run out'))).toBe('wicket run out');
  expect(ballKind(ball({ extraType: 'legbye', extras: 1 }))).toBe('leg bye, 1');
});
