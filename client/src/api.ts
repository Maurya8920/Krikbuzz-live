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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error('Could not reach the server. Check your internet and try again.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error ?? 'Something went wrong. Please try again.');
  return body as T;
}

const post = <T>(path: string, data: object) =>
  request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });

export const login = (data: { email: string; password: string }) => post<Session>('/api/auth/login', data);
export const signup = (data: { email: string; password: string; name: string }) =>
  post<Session>('/api/auth/signup', data);
export const getMatches = () => request<{ matches: Match[] }>('/api/matches').then((r) => r.matches);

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
