import { createApp } from './app.js';
import { createPool } from './db.js';
import { requireEnv, requireJwtSecret } from './env.js';
import { Hub } from './hub.js';
import { getLeaderboard, scorePredictions, type OverId } from './predictions.js';
import { Simulator } from './simulator/simulator.js';

const db = createPool(requireEnv('DATABASE_URL'));
const jwtSecret = requireJwtSecret();
const port = Number(process.env.PORT) || 4000;

const MATCH_ID = 'demo';

const hub = new Hub(db, (matchId) => simulators.get(matchId)?.touch());
const demo = new Simulator({
  db,
  matchId: MATCH_ID,
  onBall: (ball) => hub.broadcast(MATCH_ID, ball),
  onOverEnd: (over) => void finishOver(over),
  hasViewers: () => hub.viewers(MATCH_ID) > 0,
});
const simulators = new Map([[MATCH_ID, demo]]);

/** Runs beside the match, so scoring never delays a ball. */
async function finishOver(over: OverId): Promise<void> {
  try {
    const scored = await scorePredictions(db, MATCH_ID, over);
    if (scored > 0) {
      hub.publish(MATCH_ID, { type: 'leaderboard', leaderboard: await getLeaderboard(db, MATCH_ID) });
    }
  } catch (err) {
    // The next over scores anything that was missed.
    console.error('Scoring failed:', (err as Error).message);
  }
}

const publish = (matchId: string, message: object) => hub.publish(matchId, message);
const server = createApp({ db, jwtSecret, simulators, publish }).listen(port, () => {
  console.log(`Krikbuzz Live is running on http://localhost:${port}`);
  demo.start();
});
hub.attach(server);

async function shutdown(): Promise<void> {
  setTimeout(() => process.exit(1), 10_000).unref();
  hub.close();
  server.close();
  await demo.stop();
  await db.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
