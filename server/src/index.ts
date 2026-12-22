import { createApp } from './app.js';
import { createPool } from './db.js';
import { requireEnv, requireJwtSecret } from './env.js';

const db = createPool(requireEnv('DATABASE_URL'));
const jwtSecret = requireJwtSecret();
const port = Number(process.env.PORT) || 4000;

const server = createApp({ db, jwtSecret }).listen(port, () => {
  console.log(`Krikbuzz Live is running on http://localhost:${port}`);
});

function shutdown(): void {
  server.close(() => void db.end().then(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
