import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Match } from '../balls.js';
import { getChatMessages, MAX_CHAT_LENGTH, saveChatMessage } from '../chat/messages.js';
import { isAbusive } from '../chat/moderation.js';
import { SlidingRateLimit } from '../chat/rateLimit.js';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { addPrediction, getLeaderboard, getMyPredictions } from '../predictions.js';
import { OVERS_PER_INNINGS } from '../scorecard.js';
import { BUCKETS } from '../scoring.js';

const predictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)], 'innings must be 1 or 2'),
  over: z
    .number('over must be a number')
    .int('over must be a whole number')
    .min(0, 'over must be 0 or more')
    .max(OVERS_PER_INNINGS - 1, `over must be ${OVERS_PER_INNINGS - 1} or less`),
  bucket: z.enum(BUCKETS, `bucket must be ${BUCKETS.join(', ')}`),
});

const chatSchema = z.object({
  text: z
    .string('Write a message first')
    .trim()
    .min(1, 'Write a message first')
    .max(MAX_CHAT_LENGTH, `Keep it under ${MAX_CHAT_LENGTH} characters`),
});

interface FanRouteOptions {
  db: Db;
  requireAuth: RequestHandler;
  findMatch: (id: string) => Promise<Match>;
  /** Sends a message to everyone watching the match. */
  publish: (matchId: string, message: object) => void;
}

/** Predictions, leaderboard and chat. */
export function fanRoutes({ db, requireAuth, findMatch, publish }: FanRouteOptions): Router {
  const router = Router();
  const chatLimit = new SlidingRateLimit(5, 10_000);

  router.post('/:id/predictions', requireAuth, async (req, res) => {
    const input = predictionSchema.parse(req.body ?? {});
    const match = await findMatch(String(req.params.id));
    const prediction = await addPrediction(db, match.id, req.user!.id, input);
    res.status(201).json({ prediction });
  });

  router.get('/:id/predictions/me', requireAuth, async (req, res) => {
    const match = await findMatch(String(req.params.id));
    res.json({ predictions: await getMyPredictions(db, match.id, req.user!.id) });
  });

  router.get('/:id/leaderboard', async (req, res) => {
    const match = await findMatch(req.params.id);
    res.json({ leaderboard: await getLeaderboard(db, match.id) });
  });

  router.get('/:id/chat', async (req, res) => {
    const match = await findMatch(req.params.id);
    res.json({ messages: await getChatMessages(db, match.id) });
  });

  router.post('/:id/chat', requireAuth, async (req, res) => {
    const { text } = chatSchema.parse(req.body ?? {});
    const user = req.user!;
    // Blocked messages count too, so nobody can test bad words without a limit.
    const waitSeconds = chatLimit.hit(String(user.id));
    if (waitSeconds) {
      res.set('Retry-After', String(waitSeconds));
      throw new HttpError(429, `You are sending messages too fast. Wait ${waitSeconds} seconds`);
    }
    const match = await findMatch(String(req.params.id));
    if (isAbusive(text)) throw new HttpError(422, 'This message was blocked. Please keep the chat friendly');
    const message = await saveChatMessage(db, match.id, user, text);
    publish(match.id, { type: 'chat', message });
    res.status(201).json({ message });
  });

  return router;
}
