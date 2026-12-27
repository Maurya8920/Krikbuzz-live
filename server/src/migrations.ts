import { readdir, readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import type { Db } from './db.js';

const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);

/** Applies every new .sql file, in name order, in one transaction. */
export async function runMigrations(db: Db): Promise<string[]> {
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  const client = await db.connect();
  const applied: string[] = [];
  try {
    await client.query('BEGIN');
    // Two servers starting together must not migrate at the same time.
    await client.query('SELECT pg_advisory_xact_lock(727001)');
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
    );
    const { rows } = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
    const done = new Set(rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      await client.query(await readFile(new URL(file, MIGRATIONS_DIR), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      applied.push(file);
    }
    await client.query('COMMIT');
    return applied;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function seedDemoMatch(db: Db): Promise<void> {
  await db.query(
    `INSERT INTO matches (id, team_a, team_b, status)
     VALUES ('demo', 'India', 'Australia', 'live') ON CONFLICT (id) DO NOTHING`,
  );
}

/**
 * Public demo logins, shown on the login page so anyone can try the app.
 * These passwords are not secrets; the demo admin can only bowl an extra ball.
 */
export const DEMO_USERS = [
  { email: 'fan@krikbuzz.live', password: 'fan12345', name: 'Demo Fan', role: 'fan' },
  { email: 'admin@krikbuzz.live', password: 'admin12345', name: 'Demo Admin', role: 'admin' },
] as const;

/**
 * Creates (or resets) the demo logins. Idempotent. `excludeEmail` is the real
 * admin from the environment: if it ever equals a demo email, that demo user
 * is skipped so seeding can never overwrite the real admin's password or role.
 */
export async function seedDemoUsers(db: Db, excludeEmail?: string): Promise<void> {
  for (const user of DEMO_USERS) {
    if (excludeEmail?.toLowerCase() === user.email) continue;
    await db.query(
      `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE
       SET password_hash = EXCLUDED.password_hash, name = EXCLUDED.name, role = EXCLUDED.role`,
      [user.email, await bcrypt.hash(user.password, 10), user.name, user.role],
    );
  }
}
