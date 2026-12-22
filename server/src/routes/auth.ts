import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { signToken, type User } from '../middleware/auth.js';

const email = z.string('Email is required').trim().toLowerCase().pipe(z.email('Enter a valid email'));

const signupSchema = z.object({
  email,
  password: z
    .string('Password is required')
    .min(6, 'Password must be at least 6 characters')
    // bcrypt silently ignores everything after 72 bytes.
    .refine((p) => Buffer.byteLength(p) <= 72, 'Password is too long'),
  name: z.string('Name is required').trim().min(1, 'Name is required').max(60, 'Name is too long'),
});
const loginSchema = z.object({ email, password: z.string('Password is required').min(1, 'Password is required') });

// Compared when the email does not exist, so both failures take the same time.
const DUMMY_HASH = bcrypt.hashSync('no-such-user', 10);

export function authRoutes(db: Db, jwtSecret: string): Router {
  const router = Router();

  // Generous on purpose: many fans can share one mobile network IP.
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: 300,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many requests. Please wait a minute.' },
    }),
  );

  // Strict on guessing: 10 failed logins per email and IP in 15 minutes.
  const failedLoginLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) =>
      `${ipKeyGenerator(req.ip ?? '')}|${String(req.body?.email ?? '').trim().toLowerCase()}`,
    message: { error: 'Too many failed logins. Please try again in 15 minutes.' },
  });

  router.post('/signup', async (req, res) => {
    // Unknown fields such as "role" are dropped here. New users are always fans.
    const input = signupSchema.parse(req.body ?? {});
    const hash = await bcrypt.hash(input.password, 10);
    const { rows } = await db.query<User>(
      `INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING
       RETURNING id::int AS id, email, name, role`,
      [input.email, hash, input.name],
    );
    const user = rows[0];
    if (!user) throw new HttpError(409, 'This email is already registered. Please log in');
    res.status(201).json({ token: signToken(user, jwtSecret), user });
  });

  router.post('/login', failedLoginLimit, async (req, res) => {
    const input = loginSchema.parse(req.body ?? {});
    const { rows } = await db.query<User & { password_hash: string }>(
      'SELECT id::int AS id, email, name, role, password_hash FROM users WHERE email = $1',
      [input.email],
    );
    const row = rows[0];
    const ok = await bcrypt.compare(input.password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok) throw new HttpError(401, 'Wrong email or password');
    const user: User = { id: row.id, email: row.email, name: row.name, role: row.role };
    res.json({ token: signToken(user, jwtSecret), user });
  });

  return router;
}
