import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { createPool } from './db.js';
import { requireEnv } from './env.js';
import { seedDemoMatch, seedDemoUsers } from './migrations.js';

const databaseUrl = requireEnv('DATABASE_URL');
const email = requireEnv('ADMIN_EMAIL').toLowerCase();
const password = requireEnv('ADMIN_PASSWORD');

if (!z.email().safeParse(email).success) {
  console.error('ADMIN_EMAIL is not a valid email.');
  process.exit(1);
}
if (password.length < 10 || Buffer.byteLength(password) > 72) {
  console.error('ADMIN_PASSWORD must be 10 to 72 characters.');
  process.exit(1);
}

const db = createPool(databaseUrl);
try {
  await seedDemoMatch(db);
  await db.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, 'Admin', 'admin')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin'`,
    [email, await bcrypt.hash(password, 10)],
  );
  // Public demo logins for the login page. The real admin above is excluded,
  // so this can never overwrite their password or role.
  await seedDemoUsers(db, email);
  console.log('Seeded: demo match, admin user and demo logins.');
} catch (err) {
  console.error('Seed failed. Did you run "npm run migrate" first?', err);
  process.exitCode = 1;
} finally {
  await db.end();
}
