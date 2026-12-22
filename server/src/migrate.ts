import { createPool } from './db.js';
import { requireEnv } from './env.js';
import { runMigrations } from './migrations.js';

const db = createPool(requireEnv('DATABASE_URL'));
try {
  const applied = await runMigrations(db);
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is already up to date.');
} catch (err) {
  console.error('Migration failed:', err);
  process.exitCode = 1;
} finally {
  await db.end();
}
