import { z } from 'zod';
import type { Db } from '../db.js';
import type { Delivery } from '../scorecard.js';
import { SQUADS } from '../simulator/engine.js';
import type { Ai } from './gemini.js';

const MAX_LENGTH = 140;
const LINES_PER_KIND = 60;

const INSTRUCTIONS = `You are a cricket commentator. For each ball in the input write ONE lively sentence of 6 to 16 words.

Rules:
- Use only the facts given for that ball. The balls are in random order and have nothing to do with each other.
- Name the batter or the bowler with the full name exactly as given. Name nobody else.
- Do not write digits. Do not mention the score, the over, the match situation or other balls.
- Do not invent details: no shot names, no field positions, no kind of delivery, no fielders, no crowd.
- Vary the wording between balls.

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

/** Things the ball data does not contain. A line with one of these was made up. */
const INVENTED =
  /\b(covers?|mid-?(wicket|on|off)|long-?(on|off|leg)|third man|point|slips?|gully|fine leg|square|leg side|off side|yorkers?|bouncers?|full toss|googly|spin\w*|seam\w*|swing\w*|dri(ve|ves|ven|ving)|drove|pull\w*|cuts?|swe(ep|eps|pt)|flick\w*|hook\w*|glanc\w*|edge[sd]?|crowd|stadium|fans|keeper|fielders?|captain|partnership|innings|target|score(board|line)?|century|fifty)\b/i;

const NUMBER_WORDS: [RegExp, number][] = [
  [/\b(single|one)\b/i, 1],
  [/\b(two|couple|brace|double)\b/i, 2],
  [/\b(three|triple)\b/i, 3],
  [/\bfours?\b|\bboundary\b/i, 4],
  [/\b(five|seven|eight|nine|ten)\b/i, -1],
  [/\b(six|sixes|maximum)\b/i, 6],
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
  if (total(ball) > 0 && /\b(dot|no runs?|nothing)\b/i.test(rest)) return false;
  if (total(ball) === 0 && !ball.isWicket && /\b(ropes?|runs? (added|taken|scored))\b/i.test(rest)) return false;
  return true;
}

/** Always available, always correct, a little plain. */
export function plainLine(ball: Delivery): string {
  const { batter, bowler } = ball;
  if (ball.isWicket) {
    switch (ball.wicketType) {
      case 'bowled':
        return `Bowled! ${bowler} gets through ${batter}.`;
      case 'lbw':
        return `LBW! ${bowler} traps ${batter} in front.`;
      case 'caught':
        return `Caught! ${batter} has to go, and ${bowler} has the wicket.`;
      default:
        return `Run out! ${batter} is short of the crease.`;
    }
  }
  if (ball.extraType === 'wide') return `${bowler} strays wide and gives away an extra.`;
  if (ball.extraType === 'noball') return `${bowler} oversteps. That is a no-ball, and a free hit comes next.`;
  if (ball.extraType) {
    return `${batter} misses it, but the batters still take ${ball.extraType === 'bye' ? 'a bye' : 'a leg bye'}.`;
  }
  switch (ball.runsBat) {
    case 0:
      return `${bowler} keeps ${batter} quiet.`;
    case 4:
      return `Four! ${batter} finds the boundary off ${bowler}.`;
    case 6:
      return `Six! ${batter} sends ${bowler} over the rope.`;
    default:
      return `${batter} works ${bowler} away for ${['', 'one', 'two', 'three'][ball.runsBat]}.`;
  }
}

/**
 * Writes one line for every ball, ahead of time. The match plan is known on the server,
 * so the next over is sent to the AI while the current one is being bowled. When the ball
 * comes, lineFor() answers at once from memory: the live feed never waits for the AI.
 */
export class CommentaryWriter {
  private readonly bank = new Map<string, string[]>();
  private readonly ready = new Map<string, string>();
  private runId = 0;
  private preparedUpTo = 0;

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
    if (fresh) return fresh;
    const saved = this.bank.get(ballKind(ball));
    if (!saved?.length) return plainLine(ball);
    return saved[Math.floor(Math.random() * saved.length)]!
      .replaceAll('{batter}', ball.batter)
      .replaceAll('{bowler}', ball.bowler);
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

    for (const { id, line } of result.value.lines) {
      const item = items[id - 1];
      const text = line.trim();
      if (!item || !isFaithful(text, item.ball)) continue;
      if (runId === this.runId) this.ready.set(`${runId}:${item.index}`, text);
      const kind = ballKind(item.ball);
      const pattern = text.replaceAll(item.ball.batter, '{batter}').replaceAll(item.ball.bowler, '{bowler}');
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
