import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { answerFromData, createAsk } from '../ai/ask.js';
import type { Ai } from '../ai/gemini.js';
import { createModerator } from '../ai/moderate.js';
import { getBallsSince, type Match } from '../balls.js';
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

const askSchema = z.object({
  question: z
    .string('Ask a question first')
    .trim()
    .min(1, 'Ask a question first')
    .max(200, 'Keep the question under 200 characters'),
});

interface FanRouteOptions {
  db: Db;
  requireAuth: RequestHandler;
  findMatch: (id: string) => Promise<Match>;
  /** Sends a message to everyone watching the match. */
  publish: (matchId: string, message: object) => void;
  ai: Ai;
}

/** Predictions, leaderboard, chat and questions. */
export function fanRoutes({ db, requireAuth, findMatch, publish, ai }: FanRouteOptions): Router {
  const router = Router();
  const chatLimit = new SlidingRateLimit(5, 10_000);
  const askLimit = new SlidingRateLimit(20, 60_000);
  const understand = createAsk(ai);
  const isAbusiveForAi = createModerator(ai);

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
    // The word filter is free and instant. The AI sees only what passed it.
    if (isAbusive(text) || (await isAbusiveForAi(text))) throw new HttpError(422, 'This message was blocked. Please keep the chat friendly');
    const message = await saveChatMessage(db, match.id, user, text);
    publish(match.id, { type: 'chat', message });
    res.status(201).json({ message });
  });

  // No login needed. The limit is per network address and protects the free AI quota.
  router.post('/:id/ask', async (req, res) => {
    const { question } = askSchema.parse(req.body ?? {});
    const waitSeconds = askLimit.hit(req.ip ?? '');
    if (waitSeconds) {
      res.set('Retry-After', String(waitSeconds));
      throw new HttpError(429, `Too many questions. Wait ${waitSeconds} seconds`);
    }
    const match = await findMatch(String(req.params.id));
    const query = await understand(question, match);
    // Read the balls after the AI has answered, so the numbers are from this moment.
    const balls = (await getBallsSince(db, match.id, match.runSince)).filter((b) => b.runId === match.runId);
    res.json({ answer: answerFromData(query, match, balls) });
  });

  return router;
}
