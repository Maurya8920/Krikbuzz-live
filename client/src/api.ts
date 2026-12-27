export interface User {
  id: number;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}
export interface Session {
  token: string;
  user: User;
}
export interface Match {
  id: string;
  teamA: string;
  teamB: string;
  status: 'upcoming' | 'live' | 'completed';
  runId: number;
  /** The live feed starts after this seq, so it holds the whole current match. */
  runSince: number;
}

export type Bucket = '0-5' | '6-10' | '11+';
export interface Prediction {
  runId: number;
  innings: 1 | 2;
  /** Starts at 0, like the over of a ball. */
  over: number;
  bucket: Bucket;
  /** null until the over is finished. */
  points: number | null;
}
export interface LeaderboardRow {
  rank: number;
  userId: number;
  name: string;
  points: number;
  correct: number;
  predictions: number;
}
export interface ChatMessage {
  id: number;
  userId: number;
  name: string;
  text: string;
  createdAt: string;
}
/**
 * Recap of one finished innings. The list may hold the previous run's
 * summaries until the current run's first innings ends.
 */
export interface InningsSummary {
  runId: number;
  innings: 1 | 2;
  team: string;
  headline: string;
  highlights: [string, string, string];
  source: 'ai' | 'template';
}

export class ApiError extends Error {
  constructor(
    message: string,
    /** HTTP status. 0 means the server could not be reached. */
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError('Could not reach the server. Check your internet and try again.', 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) {
    throw new ApiError(body?.error ?? 'Something went wrong. Please try again.', res.status);
  }
  return body as T;
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

const post = <T>(path: string, data: object, token?: string) =>
  request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && bearer(token)) },
    body: JSON.stringify(data),
  });

export const login = (data: { email: string; password: string }) => post<Session>('/api/auth/login', data);
export const signup = (data: { email: string; password: string; name: string }) =>
  post<Session>('/api/auth/signup', data);
export const getMatches = () => request<{ matches: Match[] }>('/api/matches').then((r) => r.matches);

const matchPath = (matchId: string) => `/api/matches/${encodeURIComponent(matchId)}`;

export const getMyPredictions = (matchId: string, token: string) =>
  request<{ predictions: Prediction[] }>(`${matchPath(matchId)}/predictions/me`, {
    headers: bearer(token),
  }).then((r) => r.predictions);
export const sendPrediction = (
  matchId: string,
  token: string,
  data: Pick<Prediction, 'innings' | 'over' | 'bucket'>,
) =>
  post<{ prediction: Prediction }>(`${matchPath(matchId)}/predictions`, data, token).then((r) => r.prediction);
export const getLeaderboard = (matchId: string) =>
  request<{ leaderboard: LeaderboardRow[] }>(`${matchPath(matchId)}/leaderboard`).then((r) => r.leaderboard);
export const getChat = (matchId: string) =>
  request<{ messages: ChatMessage[] }>(`${matchPath(matchId)}/chat`).then((r) => r.messages);
export const sendChat = (matchId: string, token: string, text: string) =>
  post<{ message: ChatMessage }>(`${matchPath(matchId)}/chat`, { text }, token).then((r) => r.message);
export const askMatch = (matchId: string, question: string) =>
  post<{ answer: string }>(`${matchPath(matchId)}/ask`, { question }).then((r) => r.answer);
export const getSummary = (matchId: string) =>
  request<{ summaries: InningsSummary[] }>(`${matchPath(matchId)}/summary`).then((r) => r.summaries);

const KEY = 'krikbuzz-session';

export function loadSession(): Session | null {
  try {
    const session = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return session?.token && session?.user ? session : null;
  } catch {
    return null;
  }
}

export function saveSession(session: Session | null): void {
  try {
    if (session) localStorage.setItem(KEY, JSON.stringify(session));
    else localStorage.removeItem(KEY);
  } catch {
    // Private mode: the login simply lasts until the tab closes.
  }
}
