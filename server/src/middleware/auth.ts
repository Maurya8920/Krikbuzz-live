import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';

export interface User {
  id: number;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

export function signToken(user: User, secret: string): string {
  return jwt.sign({}, secret, { subject: String(user.id), expiresIn: '7d', algorithm: 'HS256' });
}

/** 401 unless the request has a valid "Authorization: Bearer <token>" header. */
export function createRequireAuth(db: Db, secret: string): RequestHandler {
  return async (req, _res, next) => {
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) throw new HttpError(401, 'Please log in');

    let userId: string | undefined;
    try {
      const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
      userId = typeof payload === 'object' ? payload.sub : undefined;
    } catch {
      throw new HttpError(401, 'Your session has expired. Please log in again');
    }

    // The role is read from the database, so a demoted admin loses access at once.
    const { rows } = await db.query<User>(
      'SELECT id::int AS id, email, name, role FROM users WHERE id = $1',
      [userId],
    );
    if (!rows[0]) throw new HttpError(401, 'Please log in');
    req.user = rows[0];
    next();
  };
}

/** Use after requireAuth. 403 for anyone who is not an admin. */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (req.user?.role !== 'admin') throw new HttpError(403, 'Admins only');
  next();
};
