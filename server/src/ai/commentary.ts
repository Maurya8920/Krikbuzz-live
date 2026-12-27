import { z } from 'zod';
import type { Db } from '../db.js';
import type { Delivery } from '../scorecard.js';
import { SQUADS } from '../simulator/engine.js';
import type { Ai } from './gemini.js';

const MAX_LENGTH = 140;
const LINES_PER_KIND = 60;

const INSTRUCTIONS = `You are a lively TV cricket commentator. For each ball in the input write ONE punchy sentence of 6 to 16 words, the way it would sound live on air.

Rules:
- Use only the facts given for that ball. The balls are in random order and have nothing to do with each other.
- Name the batter or the bowler with the full name exactly as given. Name nobody else.
- Do not write digits. Do not mention the score, the over, the match situation or other balls, and do not hint at what happened before or after: no "again", "another" or "first".
- Do not invent details: no shot names, no field positions, no kind of delivery, no fielders, no crowd, no pitch or weather.
- Do not describe how the ball was played or how anyone feels. The result is all you know: no defending, blocking, leaving, beaten, mistimed, edges, appeals, pressure, momentum, confidence or struggling.
- Vary the openings and the wording. Never repeat a sentence, and never start two lines in one reply with the same word or phrase. No stock phrases like "take a bow" or "shot of the match".

Style examples (use the real names from the input, never "the batter" or "the bowler"):
- Dot ball: "Nothing doing there. The bowler keeps the batter quiet."
- Four: "Four! The batter finds the boundary in style."
- Six: "What a hit! The batter clears the rope for a maximum."
- Bowled: "Bowled! The bowler gets through and the batter has to go."

Reply as {"lines":[{"id":1,"line":"..."}]} with one entry for every ball.`;

const replySchema = z.object({ lines: z.array(z.object({ id: z.number(), line: z.string() })) });

/** Balls with the same kind can share a sentence, apart from the names. */
export function ballKind(ball: Delivery): string {
  if (ball.isWicket) return `wicket ${ball.wicketType}`;
  if (ball.extraType === 'wide') return 'wide';
  if (ball.extraType === 'noball') return `no-ball, ${ball.runsBat} off the bat`;
  if (ball.extraType) return `${ball.extraType === 'bye' ? 'bye' : 'leg bye'}, ${ball.extras}`;
  return `${ball.runsBat} off the bat`;
}

const total = (ball: Delivery) => ball.runsBat + ball.extras;
const NAME_PARTS = Object.values(SQUADS).flat().flatMap((name) => name.toLowerCase().split(' '));

/**
 * Things the ball data does not contain. A line with one of these was made up:
 * field positions, shot and delivery names, how the ball was played (defended,
 * blocked, left, beaten, mistimed, edged, appealed), feelings and match
 * context (pressure, momentum, confidence, struggling), and stock phrases.
 */
const INVENTED =
  /\b(covers?|mid-?(wicket|on|off)|long-?(on|off|leg)|third man|point|slips?|gully|fine leg|square|leg side|off side|down leg|outside off|deep|yorkers?|bouncers?|full toss|full ball|short ball|length|slower|quicker|flight\w*|pace|googly|spin\w*|seam\w*|swing\w*|swung|dri(ve|ves|ven|ving)|drove|pull\w*|cuts?|swe(ep|eps|pt)|flick\w*|hook\w*|glanc\w*|slog\w*|loft\w*|chip(ped|s)?|dab\w*|paddle|ramp|scoop|reverse|heave[sd]?|edge[sd]?|defend\w*|defensive|block\w*|leav\w*|left|shoulder arms|beaten|beat the bat|past the bat|miss(es|ed|ing)?|mistim\w*|tim(e|ed|ing)|power\w*|today|appeal\w*|howzat|shout\w*|umpire\w*|review|drs|pads?|in the air|along the ground|down the ground|races? (away|to)|drop(ped|s)?|misfield\w*|fumbl\w*|direct hit|throw\w*|stumped|stumping|crowd|stadium|fans|stands|dugout|dressing room|teammates?|keeper|fielders?|captain|skipper|opener|finisher|anchor|partnership|innings|target|score(board|line)?|rate|equation|situation|platform|collapse\w*|rebuild\w*|counter-?attack\w*|onslaught|carnage|century|fifty|maiden|hat-?trick|pitch|dew|toss|weather|outfield|pressure|momentum|confident\w*|confidence|struggl\w*|nervous|calm|composed|frustrat\w*|angry|delighted|relieved|desperate|anxious|fearless|aggress\w*|cautious|watchful|intent|rhythm|in form|out of form|dominat\w*|in control|upper hand|on top|trouble|danger\w*|crucial|vital|expensive|costly|rotat\w*|celebrat\w*|jubilant|ecstatic|devastated|gutted|ruthless|relentless|take a bow|shot of the (day|match|tournament)|highlight reel|textbook|copybook|masterclass|again|another|finally)\b/i;

const NUMBER_WORDS: [RegExp, number][] = [
  [/\b(single|one)\b/i, 1],
  [/\b(two|couple|brace|double|pair)\b/i, 2],
  [/\b(three|triple|treble)\b/i, 3],
  [/\bfours?\b|\bboundary\b/i, 4],
  [/\b(five|seven|eight|nine|ten|dozen)\b/i, -1],
  [/\b(six|sixes|maximum|half dozen)\b/i, 6],
];

/** True if the line says nothing that the ball data does not say. */
export function isFaithful(line: string, ball: Delivery): boolean {
  if (line.length < 15 || line.length > MAX_LENGTH || /[\d\n{}<>]/.test(line) || INVENTED.test(line)) return false;
  if (!line.includes(ball.batter) && !line.includes(ball.bowler)) return false;

  const rest = line.replaceAll(ball.batter, '').replaceAll(ball.bowler, '');
  const words = rest.toLowerCase().split(/[^\p{L}]+/u);
  if (words.some((word) => NAME_PARTS.includes(word))) return false;

  if (NUMBER_WORDS.some(([word, runs]) => word.test(rest) && runs !== ball.runsBat && runs !== ball.extras)) return false;
  if (!ball.isWicket && /\b(out|gone|wickets?|dismiss\w*|bowled|caught|lbw|departs?)\b/i.test(rest)) return false;
  if (ball.isWicket) {
    const wrong = { bowled: /\b(caught|catch|lbw|run out)\b/i, caught: /\b(bowled|lbw|run out|stumps)\b/i, lbw: /\b(caught|catch|run out|bowled)\b/i, 'run out': /\b(caught|catch|lbw|bowled)\b/i };
    if (ball.wicketType && wrong[ball.wicketType].test(rest)) return false;
  }
  if (ball.extraType !== 'wide' && /\bwides?\b/i.test(rest)) return false;
  if (ball.extraType !== 'noball' && /\bno[- ]ball\b/i.test(rest)) return false;
  // Only a no-ball tells us a free hit comes next; on any other ball it is a guess.
  if (ball.extraType !== 'noball' && /\bfree hit\b/i.test(rest)) return false;
  if (total(ball) > 0 && /\b(dot|no runs?|nothing)\b/i.test(rest)) return false;
  if (total(ball) === 0 && !ball.isWicket && /\b(ropes?|runs? (added|taken|scored))\b/i.test(rest)) return false;
  return true;
}

/** Plain wordings for one ball. The first is the original line for that kind. */
function plainVariants(ball: Delivery): string[] {
  const { batter, bowler } = ball;
  if (ball.isWicket) {
    switch (ball.wicketType) {
      case 'bowled':
        return [
          `Bowled! ${bowler} gets through ${batter}.`,
          `Bowled! ${batter} is out, and ${bowler} takes the wicket.`,
          `That is bowled. ${bowler} dismisses ${batter}.`,
        ];
      case 'lbw':
        return [
          `LBW! ${bowler} traps ${batter} in front.`,
          `LBW! ${batter} is out, and ${bowler} takes the wicket.`,
          `${batter} is given out lbw to ${bowler}.`,
        ];
      case 'caught':
        return [
          `Caught! ${batter} has to go, and ${bowler} has the wicket.`,
          `Caught! ${bowler} has ${batter} out.`,
          `${batter} is caught, and ${bowler} takes the wicket.`,
        ];
      default:
        return [
          `Run out! ${batter} is short of the crease.`,
          `Run out! ${batter} does not make it back.`,
          `${batter} is run out, short of the crease.`,
        ];
    }
  }
  if (ball.extraType === 'wide') {
    return [
      `${bowler} strays wide and gives away an extra.`,
      `That is called wide. ${bowler} gives away an extra.`,
      `${bowler} bowls a wide, so an extra is added.`,
      `A wide from ${bowler}, and an extra goes to the batting side.`,
    ];
  }
  if (ball.extraType === 'noball') {
    return [
      `${bowler} oversteps. That is a no-ball, and a free hit comes next.`,
      `No-ball called against ${bowler}. ${batter} stays at the crease.`,
      `${bowler} has overstepped, so that is a no-ball.`,
    ];
  }
  if (ball.extraType) {
    const label = ball.extraType === 'bye' ? 'bye' : 'leg bye';
    const word = ['', 'one', 'two', 'three', 'four'][ball.extras] ?? '';
    const plural = ball.extras === 1 ? label : `${label}s`;
    const counted = word ? `${word} ${plural}` : plural;
    return [
      `The batters take ${counted} off ${bowler}.`,
      `${counted.charAt(0).toUpperCase()}${counted.slice(1)} taken off ${bowler}, and the batters cross.`,
    ];
  }
  switch (ball.runsBat) {
    case 0:
      return [
        `${bowler} keeps ${batter} quiet.`,
        `No run there. ${bowler} holds ${batter} in check.`,
        `Dot ball. ${batter} finds no way past ${bowler}.`,
        `${bowler} gives ${batter} nothing from that ball.`,
      ];
    case 1:
      return [
        `${batter} works ${bowler} away for one.`,
        `${batter} takes a single off ${bowler}.`,
        `A single for ${batter} off the bowling of ${bowler}.`,
        `${bowler} concedes a single to ${batter}.`,
      ];
    case 2:
      return [
        `${batter} works ${bowler} away for two.`,
        `${batter} takes two runs off ${bowler}.`,
        `Two runs for ${batter} from the bowling of ${bowler}.`,
        `${bowler} is worked away by ${batter} for a couple.`,
      ];
    case 3:
      return [
        `${batter} works ${bowler} away for three.`,
        `${batter} takes three runs off ${bowler}.`,
        `Three runs for ${batter} from the bowling of ${bowler}.`,
      ];
    case 4:
      return [
        `Four! ${batter} finds the boundary off ${bowler}.`,
        `${batter} sends ${bowler} to the boundary for four.`,
        `Boundary! ${batter} gets four runs off ${bowler}.`,
        `${bowler} is hit for four by ${batter}.`,
      ];
    case 6:
      return [
        `Six! ${batter} sends ${bowler} over the rope.`,
        `${batter} clears the rope off ${bowler} for six.`,
        `Maximum! ${batter} takes six runs from ${bowler}.`,
        `${bowler} is hit for six by ${batter}.`,
      ];
    default:
      return [`${batter} works ${bowler} away.`];
  }
}

/**
 * Always available, always correct, a little plain. The optional seed (a ball
 * index or seq) picks the wording deterministically, so the same ball always
 * gets the same line but neighbouring balls of a kind do not all sound alike.
 * No seed means the original wording.
 */
export function plainLine(ball: Delivery, seed = 0): string {
  const variants = plainVariants(ball);
  const pick = (Math.imul(seed, 2654435761) >>> 0) % variants.length;
  return variants[pick]!;
}

/**
 * Writes one line for every ball, ahead of time. The match plan is known on the server,
 * so the next over is sent to the AI while the current one is being bowled. When the ball
 * comes, lineFor() answers at once from memory: the live feed never waits for the AI.
 */
export class CommentaryWriter {
  private readonly bank = new Map<string, string[]>();
  private readonly ready = new Map<string, { line: string; pattern: string }>();
  private runId = 0;
  private preparedUpTo = 0;
  /** The last pattern and line served, so we never serve the same one twice in a row. */
  private lastPattern: string | null = null;
  private lastLine: string | null = null;

  constructor(
    private readonly db: Db,
    private readonly ai: Ai,
    /** With nobody watching we use saved lines and keep the AI budget. */
    private readonly hasViewers: () => boolean = () => true,
  ) {}

  /** Reads the saved lines. */
  async load(): Promise<void> {
    const { rows } = await this.db.query<{ kind: string; line: string }>(
      'SELECT kind, line FROM commentary_lines ORDER BY id',
    );
    for (const { kind, line } of rows) this.remember(kind, line);
  }

  /** Call before every ball. Starts work for the rest of this over and the next one. */
  prepare(runId: number, plan: Delivery[], next: number): Promise<void> {
    if (runId !== this.runId) {
      this.runId = runId;
      this.preparedUpTo = 0;
      this.ready.clear();
    }
    if (!this.hasViewers()) return Promise.resolve();

    const start = Math.max(next, this.preparedUpTo);
    const end = endOfNextOver(plan, next);
    if (start >= end) return Promise.resolve();
    this.preparedUpTo = end;
    return this.write(runId, plan.slice(start, end), start).catch((err: Error) =>
      console.error('Commentary failed:', err.message),
    );
  }

  /** The line for a ball. Instant: fresh AI line, then a saved AI line, then a plain one. */
  lineFor(runId: number, index: number, ball: Delivery): string {
    const key = `${runId}:${index}`;
    const fresh = this.ready.get(key);
    this.ready.delete(key);
    if (fresh && fresh.pattern !== this.lastPattern) return this.serve(fresh.pattern, fresh.line);

    const saved = this.bank.get(ballKind(ball)) ?? [];
    // A saved pattern other than the one just served, if there is one. This
    // also covers a fresh line that would repeat the previous pattern.
    const alternatives = saved.filter((pattern) => pattern !== this.lastPattern);
    if (alternatives.length) {
      const pattern = alternatives[Math.floor(Math.random() * alternatives.length)]!;
      return this.serve(
        pattern,
        pattern.replaceAll('{batter}', ball.batter).replaceAll('{bowler}', ball.bowler),
      );
    }
    if (fresh) return this.serve(fresh.pattern, fresh.line);
    if (saved.length) {
      const pattern = saved[Math.floor(Math.random() * saved.length)]!;
      return this.serve(
        pattern,
        pattern.replaceAll('{batter}', ball.batter).replaceAll('{bowler}', ball.bowler),
      );
    }
    // Plain lines vary by ball index; step the seed if that would repeat the
    // exact line just served.
    for (let seed = index; seed < index + 4; seed++) {
      const line = plainLine(ball, seed);
      if (line !== this.lastLine) return this.serve(null, line);
    }
    return this.serve(null, plainLine(ball, index));
  }

  private serve(pattern: string | null, line: string): string {
    this.lastPattern = pattern;
    this.lastLine = line;
    return line;
  }

  private async write(runId: number, balls: Delivery[], start: number): Promise<void> {
    // Mixed up on purpose. In the right order the AI could hint at what happens next.
    const items = balls.map((ball, i) => ({ ball, index: start + i, sort: Math.random() }));
    items.sort((a, b) => a.sort - b.sort);
    const result = await this.ai({
      feature: 'commentary',
      instructions: INSTRUCTIONS,
      input: JSON.stringify(
        items.map(({ ball }, i) => ({
          id: i + 1,
          batter: ball.batter,
          bowler: ball.bowler,
          result: ballKind(ball),
        })),
      ),
      schema: replySchema,
      timeoutMs: 12_000,
    });
    if (!result.ok) return;

    // One pattern per batch: if the AI repeats a wording for two balls, the
    // second ball falls back to a saved or plain line instead of echoing.
    const seenPatterns = new Set<string>();
    // In ball order, so the earliest ball keeps a repeated wording and the
    // later ones fall back, instead of whichever the shuffle put first.
    const entries = result.value.lines
      .map(({ id, line }) => ({ item: items[id - 1], text: line.trim() }))
      .filter((e) => e.item && isFaithful(e.text, e.item.ball))
      .sort((a, b) => a.item!.index - b.item!.index);
    for (const { item, text } of entries) {
      if (!item) continue;
      const kind = ballKind(item.ball);
      const pattern = text.replaceAll(item.ball.batter, '{batter}').replaceAll(item.ball.bowler, '{bowler}');
      if (seenPatterns.has(pattern)) continue;
      seenPatterns.add(pattern);
      if (runId === this.runId) this.ready.set(`${runId}:${item.index}`, { line: text, pattern });
      if (this.remember(kind, pattern)) {
        await this.db.query('INSERT INTO commentary_lines (kind, line) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
          kind,
          pattern,
        ]);
      }
    }
  }

  private remember(kind: string, line: string): boolean {
    const lines = this.bank.get(kind) ?? [];
    this.bank.set(kind, lines);
    if (lines.length >= LINES_PER_KIND || lines.includes(line)) return false;
    lines.push(line);
    return true;
  }
}

/** Index just after the last ball of the over that follows the one `next` is in. */
function endOfNextOver(plan: Delivery[], next: number): number {
  const overOf = (ball: Delivery) => ball.innings * 100 + ball.over;
  const overs: number[] = [];
  let i = next;
  for (; i < plan.length; i++) {
    const over = overOf(plan[i]!);
    if (!overs.includes(over)) {
      if (overs.length === 2) break;
      overs.push(over);
    }
  }
  return i;
}
