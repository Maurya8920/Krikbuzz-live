import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { noAi, type Ai } from './ai/gemini.js';
import { getMatches, type Match } from './balls.js';
import type { Db } from './db.js';
import { errorHandler, HttpError } from './errors.js';
import { createRequireAuth } from './middleware/auth.js';
import { authRoutes } from './routes/auth.js';
import { fanRoutes } from './routes/fans.js';
import { matchRoutes } from './routes/matches.js';
import type { Simulator } from './simulator/simulator.js';

const CLIENT_DIR = fileURLToPath(new URL('../../client/dist', import.meta.url));

interface AppOptions {
  db: Db;
  jwtSecret: string;
  /** Match id -> the simulator that bowls it. */
  simulators: Map<string, Simulator>;
  /** Sends a message to everyone watching a match. */
  publish?: (matchId: string, message: object) => void;
  ai?: Ai;
}

export function createApp({ db, jwtSecret, simulators, publish = () => {}, ai = noAi }: AppOptions): Express {
  const app = express();
  const requireAuth = createRequireAuth(db, jwtSecret);

  /** 404 if there is no such match. Also tells the simulator that a fan is here. */
  async function findMatch(id: string): Promise<Match> {
    const [match] = await getMatches(db, id);
    if (!match) throw new HttpError(404, 'Match not found');
    simulators.get(id)?.touch();
    return match;
  }

  // Render puts one proxy in front of us. This gives rate limits the real user IP.
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.use('/api/auth', authRoutes(db, jwtSecret));
  app.use('/api/matches', matchRoutes({ db, requireAuth, findMatch, simulators, ai, publish }));
  app.use('/api/matches', fanRoutes({ db, requireAuth, findMatch, publish, ai }));
  app.use('/api', () => {
    throw new HttpError(404, 'Not found');
  });

  // After "npm run build" the same server also serves the website.
  if (existsSync(join(CLIENT_DIR, 'index.html'))) {
    // sw.js and index.html must never be cached by the browser, or fans
    // would keep an old app shell (and old service worker) after a deploy.
    app.use(
      express.static(CLIENT_DIR, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('/{*path}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile('index.html', { root: CLIENT_DIR });
    });
  }

  app.use(errorHandler);
  return app;
}
