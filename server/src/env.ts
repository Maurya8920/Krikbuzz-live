import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Works from both server/src (dev) and server/dist (production).
dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Startup error: ${name} is missing. Set it in .env (see .env.example).`);
    process.exit(1);
  }
  return value;
}

export function requireJwtSecret(): string {
  const secret = requireEnv('JWT_SECRET');
  if (secret.length < 32) {
    console.error('Startup error: JWT_SECRET must be at least 32 characters.');
    process.exit(1);
  }
  return secret;
}
