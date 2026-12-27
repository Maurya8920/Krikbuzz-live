import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { CommentaryWriter, isFaithful, plainLine } from '../src/ai/commentary.js';
import { createGemini, noAi, type Ai } from '../src/ai/gemini.js';
import {
  buildInningsFacts,
  isValidAiSummary,
  SummaryService,
  templateSummary,
} from '../src/ai/summary.js';
import type { Db } from '../src/db.js';
import type { Delivery } from '../src/scorecard.js';
import { generateMatch, SQUADS } from '../src/simulator/engine.js';

/**
 * Day 5 pure tests: no database needed, so these run anywhere.
 * The endpoint/persistence tests live in day5-routes.test.ts.
 */

const [AARAV, ROHAN, KABIR, DEV] = SQUADS.teamA as [string, string, string, string];
const REID = SQUADS.teamB[5]!;
const FENWICK = SQUADS.teamB[6]!;

const ball = (changes: Partial<Delivery> = {}): Delivery => ({
  innings: 1, over: 0, ballInOver: 1, batter: AARAV, nonStriker: ROHAN, bowler: REID,
  runsBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null,
  playerOut: null, ...changes,
});

/** India 35/2 in 3 overs. Aarav 29 (8), Reid 2/17, biggest over 18 off Fenwick. */
function inningsBalls(): Delivery[] {
  return [
    // Over 1, Reid: 13 runs, Rohan bowled.
    ball({ runsBat: 6 }), ball({ runsBat: 4 }), ball({ runsBat: 1 }),
    ball({ batter: ROHAN, nonStriker: AARAV, runsBat: 2 }),
    ball({ batter: ROHAN, nonStriker: AARAV }),
    ball({ batter: ROHAN, nonStriker: AARAV, isWicket: true, wicketType: 'bowled', playerOut: ROHAN }),
    // Over 2, Fenwick: 18 runs, the biggest over.
    ball({ over: 1, bowler: FENWICK, runsBat: 4 }), ball({ over: 1, bowler: FENWICK, runsBat: 6 }),
    ball({ over: 1, bowler: FENWICK, runsBat: 6 }), ball({ over: 1, bowler: FENWICK, runsBat: 1 }),
    ball({ over: 1, bowler: FENWICK, batter: KABIR, nonStriker: AARAV, runsBat: 1 }),
    ball({ over: 1, bowler: FENWICK, batter: KABIR, nonStriker: AARAV }),
    // Over 3, Reid: 4 runs, Kabir caught.
    ball({ over: 2, batter: KABIR, nonStriker: AARAV, isWicket: true, wicketType: 'caught', playerOut: KABIR }),
    ball({ over: 2, runsBat: 1 }),
    ball({ over: 2, batter: DEV, nonStriker: AARAV }),
    ball({ over: 2, batter: DEV, nonStriker: AARAV }),
    ball({ over: 2, batter: DEV, nonStriker: AARAV, runsBat: 2 }),
    ball({ over: 2, batter: DEV, nonStriker: AARAV, runsBat: 1 }),
  ];
}

describe('innings facts and template summary', () => {
  const facts = buildInningsFacts(inningsBalls(), 1, 'India')!;

  it('counts score, top scorer, best bowler, biggest over and boundaries from the balls', () => {
    expect(facts).toMatchObject({
      innings: 1, team: 'India', runs: 35, wickets: 2, overs: '3.0', legalBalls: 18, extras: 0,
      topScorer: { name: AARAV, runs: 29, balls: 8, fours: 2, sixes: 3 },
      bestBowler: { name: REID, wickets: 2, runs: 17, overs: '2.0' },
      biggestOver: { over: 2, runs: 18, wickets: 0, bowler: FENWICK },
      boundaries: { fours: 2, sixes: 3, total: 5 },
      result: null,
    });
    expect(buildInningsFacts(inningsBalls(), 2, 'Australia')).toBeNull();
    expect(buildInningsFacts([], 1, 'India')).toBeNull();
  });

  it('builds a grounded headline and exactly 3 highlights', () => {
    const summary = templateSummary(facts, 1);
    expect(summary).toEqual({
      runId: 1,
      innings: 1,
      team: 'India',
      headline: 'India finish on 35/2 in 3.0 overs.',
      highlights: [
        `${AARAV} top-scored with 29 runs from 8 balls, with 2 fours and 3 sixes.`,
        `${REID} took 2 wickets for 17 runs in 2.0 overs.`,
        `Over 2 was the biggest of the innings, bringing 18 runs off ${FENWICK}. India hit 2 fours and 3 sixes in all.`,
      ],
      source: 'template',
    });
  });

  it('includes the result in the headline when the facts carry one', () => {
    const chase = inningsBalls().map((b) => ({ ...b, innings: 2 as const }));
    const chaseFacts = buildInningsFacts(chase, 2, 'Australia', 'Australia won by 5 wickets')!;
    expect(templateSummary(chaseFacts).headline).toBe(
      'Australia won by 5 wickets. Australia finish on 35/2 in 3.0 overs.',
    );
    const ai = {
      headline: 'Australia won by 5 wickets in 3.0 overs.',
      highlights: [...templateSummary(chaseFacts).highlights],
    };
    expect(isValidAiSummary(ai, chaseFacts)).toBe(true);
    // The opposite result is still an invention.
    expect(isValidAiSummary({ ...ai, headline: 'Australia tied the match in 3.0 overs.' }, chaseFacts)).toBe(false);
  });
});

describe('AI summary validation', () => {
  const facts = buildInningsFacts(inningsBalls(), 1, 'India')!;
  const good = {
    headline: 'India finish on 35/2 in 3.0 overs.',
    highlights: [...templateSummary(facts).highlights],
  };

  it('accepts a summary that only rephrases the facts', () => {
    expect(isValidAiSummary(good, facts)).toBe(true);
  });

  it.each([
    ['an invented number', { ...good, highlights: [`${AARAV} top-scored with 30 runs from 8 balls.`, ...good.highlights.slice(1)] }],
    ['a worked-out number', { ...good, headline: 'India finish on 35/2 at 11.67 an over.' }],
    ['a number word not in the facts', { ...good, headline: 'India finish thirty-five for two here.' }],
    ['a player not in the facts', { ...good, highlights: [`${KABIR} top-scored with 29 runs from 8 balls.`, ...good.highlights.slice(1)] }],
    ['a famous name from nowhere', { ...good, highlights: ['Virat Kohli top-scored with 29 runs from 8 balls.', ...good.highlights.slice(1)] }],
    ['the other team', { ...good, headline: 'India finish on 35/2 against Australia.' }],
    ['against itself', { ...good, headline: 'India finish on 35/2 against India.' }],
    ['a result that is not in the facts', { ...good, headline: 'India won the match with 35/2 here.' }],
    ['a fifty that never happened', { ...good, highlights: [`${AARAV} made a fifty from 8 balls here.`, ...good.highlights.slice(1)] }],
    ['only two highlights', { ...good, highlights: good.highlights.slice(0, 2) }],
    ['four highlights', { ...good, highlights: [...good.highlights, 'India hit 5 boundaries in all.'] }],
    ['a repeated highlight', { ...good, highlights: [good.highlights[0]!, good.highlights[0]!, good.highlights[1]!] }],
    ['an over-long headline', { ...good, headline: `India finish on 35/2 in 3.0 overs ${'and more '.repeat(10)}` }],
    ['crowd colour', { ...good, highlights: [...good.highlights.slice(0, 2), 'The crowd loved every one of the 35 runs.'] }],
  ])('rejects %s', (_why, candidate) => {
    expect(isValidAiSummary(candidate, facts)).toBe(false);
  });

  it('falls back to the template on invented AI output, caches, and publishes once', async () => {
    const facts1 = buildInningsFacts(inningsBalls(), 1, 'India')!;
    let calls = 0;
    const lyingAi: Ai = async ({ schema }) => {
      calls++;
      const parsed = schema.safeParse({
        headline: 'India finish on 350/2 in 3.0 overs.',
        highlights: good.highlights,
      });
      return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'unavailable' };
    };
    const published: object[] = [];
    const service = new SummaryService(lyingAi, { publish: (_id, message) => published.push(message) });
    const first = await service.summaryFor('demo', 1, facts1);
    const second = await service.summaryFor('demo', 1, facts1);
    expect(first.source).toBe('template');
    expect(first.headline).toBe('India finish on 35/2 in 3.0 overs.');
    expect(second).toEqual(first);
    expect(calls).toBe(1); // cached: repeated requests do not re-call the AI
    expect(published).toEqual([{ type: 'summary', summary: first }]);
  });

  it('falls back to the template when the AI is down, and uses valid AI wording', async () => {
    const facts1 = buildInningsFacts(inningsBalls(), 1, 'India')!;
    expect((await new SummaryService(noAi).summaryFor('demo', 1, facts1)).source).toBe('template');

    const honestAi: Ai = async ({ schema, feature }) => {
      expect(feature).toBe('summary');
      const parsed = schema.safeParse(good);
      return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'unavailable' };
    };
    const summary = await new SummaryService(honestAi).summaryFor('demo', 1, facts1);
    expect(summary.source).toBe('ai');
    expect(summary.highlights).toHaveLength(3);
  });
});

describe('commentary guardrails', () => {
  it.each([
    ['defended well', `${AARAV} defended well against ${REID}.`, ball()],
    ['defends', `${AARAV} defends ${REID} with a straight bat.`, ball()],
    ['blocks', `${AARAV} blocks ${REID} and stays watchful.`, ball()],
    ['leaves', `${AARAV} leaves ${REID} alone outside off.`, ball()],
    ['left', `${AARAV} left ${REID} alone there.`, ball()],
    ['misses', `${AARAV} misses ${REID} completely there.`, ball()],
    ['beaten', `${AARAV} is beaten by ${REID} there.`, ball()],
    ['mistimed', `${AARAV} mistimes it for four off ${REID}.`, ball({ runsBat: 4 })],
    ['top edge', `${AARAV} gets a top edge for four off ${REID}.`, ball({ runsBat: 4 })],
    ['inside edge', `${AARAV} gets an inside edge for one off ${REID}.`, ball({ runsBat: 1 })],
    ['appeal', `Howzat! ${REID} appeals and ${AARAV} is out lbw.`, ball({ isWicket: true, wicketType: 'lbw', playerOut: AARAV })],
    ['pressure', `Pressure builds as ${REID} keeps ${AARAV} quiet.`, ball()],
    ['momentum', `${REID} has the momentum against ${AARAV} now.`, ball()],
    ['confident', `${AARAV} looks confident against ${REID} here.`, ball()],
    ['struggling', `${AARAV} is struggling against ${REID} here.`, ball()],
    ['power', `${AARAV} uses pure power for six off ${REID}.`, ball({ runsBat: 6 })],
    ['pace', `${REID} bowls with real pace at ${AARAV}.`, ball()],
    ['length', `${REID} hits a good length to ${AARAV}.`, ball()],
    ['timing', `Perfect timing from ${AARAV} for four off ${REID}.`, ball({ runsBat: 4 })],
    ['today', `${AARAV} is in fine touch against ${REID} today.`, ball()],
    ['stock phrase', `Take a bow, ${AARAV} hits ${REID} for six.`, ball({ runsBat: 6 })],
    ['again', `${AARAV} hits ${REID} for four again.`, ball({ runsBat: 4 })],
    ['free hit guess', `${AARAV} takes a single off ${REID} on the free hit.`, ball({ runsBat: 1 })],
  ])('rejects invented claim: %s', (_why, line, b) => {
    expect(isFaithful(line, b)).toBe(false);
  });

  it('still allows lively lines that only state the result', () => {
    expect(isFaithful(`What a hit! ${AARAV} clears the rope for a maximum.`, ball({ runsBat: 6 }))).toBe(true);
    expect(isFaithful(`${AARAV} takes a quick single off ${REID}.`, ball({ runsBat: 1 }))).toBe(true);
    expect(isFaithful(`Nothing doing there. ${REID} keeps ${AARAV} quiet.`, ball())).toBe(true);
  });

  it('plain lines vary by seed, are deterministic, and every variant is faithful', () => {
    const kinds = [
      ball(), ball({ runsBat: 1 }), ball({ runsBat: 2 }), ball({ runsBat: 4 }), ball({ runsBat: 6 }),
      ball({ extraType: 'wide', isLegal: false, extras: 1 }),
    ];
    for (const b of kinds) {
      const lines = Array.from({ length: 12 }, (_, seed) => plainLine(b, seed));
      expect(new Set(lines).size).toBeGreaterThanOrEqual(3);
      expect(plainLine(b)).toBe(plainLine(b, 0));
      expect(plainLine(b, 7)).toBe(plainLine(b, 7));
      for (const line of lines) expect(isFaithful(line, b)).toBe(true);
    }
    // Every ball of 20 matches, every seed: no undefined, no digits, faithful.
    for (let seed = 0; seed < 20; seed++) {
      for (const b of generateMatch(seed, SQUADS.teamA, SQUADS.teamB)) {
        for (let variant = 0; variant < 8; variant++) {
          const line = plainLine(b, variant);
          expect(line).not.toMatch(/undefined|\{|\d/);
          expect([line, isFaithful(line, b)]).toEqual([line, true]);
        }
      }
    }
  });

  it('never serves the same pattern twice in a row when alternatives exist', async () => {
    const fakeDb = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Db;
    const plan = Array.from({ length: 12 }, (_, i) => ball({ over: Math.floor(i / 6), ballInOver: (i % 6) + 1 }));
    let instructions = '';
    const ai: Ai = async (request) => {
      instructions = request.instructions;
      const items = JSON.parse(request.input) as { id: number; batter: string }[];
      const parsed = request.schema.safeParse({
        lines: items.map(({ id, batter }) => ({
          id,
          line: id % 2
            ? `Watch closely now, it is ${batter} in the middle.`
            : `${batter} is in the middle, watch closely now.`,
        })),
      });
      return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'unavailable' };
    };
    const writer = new CommentaryWriter(fakeDb, ai);
    await writer.prepare(1, plan, 0);
    // The prompt itself forbids the invented claims and repeated openings.
    expect(instructions).toMatch(/defending, blocking, leaving, beaten/);
    expect(instructions).toMatch(/never start two lines/i);

    const served = plan.map((b, i) => writer.lineFor(1, i, b));
    for (let i = 1; i < served.length; i++) expect(served[i]).not.toBe(served[i - 1]);
  });

  it('plain fallback lines do not repeat consecutively for the same kind', () => {
    const fakeDb = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Db;
    const writer = new CommentaryWriter(fakeDb, noAi, () => false);
    const served = Array.from({ length: 8 }, (_, i) => writer.lineFor(1, i, ball()));
    for (let i = 1; i < served.length; i++) expect(served[i]).not.toBe(served[i - 1]);
    expect(new Set(served).size).toBeGreaterThanOrEqual(3);
  });
});

describe('gemini per-attempt timeout share', () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
    server = undefined;
  });

  it('a slow first model cannot eat the whole budget', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        if (req.url?.includes('gemini-3.5')) return; // hangs: never answers
        res.writeHead(200).end(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"a":2}' }] } }] }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const ai = createGemini({
      apiKey: 'test-key',
      baseUrl: `http://localhost:${(server.address() as AddressInfo).port}`,
    });
    const started = Date.now();
    const result = await ai({
      feature: 'ask',
      instructions: 'Do it',
      input: 'hi',
      schema: z.object({ a: z.number() }),
      timeoutMs: 600,
    });
    expect(result).toEqual({ ok: true, value: { a: 2 } });
    expect(Date.now() - started).toBeLessThan(600);
  });
});
