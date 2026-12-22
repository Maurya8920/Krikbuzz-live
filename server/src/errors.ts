import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

/** Throw this anywhere in a route to send a clean JSON error. */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
  } else if (err instanceof ZodError) {
    res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid input' });
  } else if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) {
    // Broken JSON, body too large, and similar client mistakes.
    res.status(err.status).json({ error: 'Invalid request' });
  } else {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
};
