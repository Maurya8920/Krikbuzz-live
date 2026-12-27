import { useCallback, useEffect, useRef, useState } from 'react';
import { getMatches, type Match } from './api';
import { useOnline } from './useOnline';

const KEY = 'krikbuzz-matches';
/** The list changes rarely; never write it to storage more often than this. */
const WRITE_GAP_MS = 2_000;

interface SavedMatches {
  savedAt: number;
  matches: Match[];
}

const isMatch = (m: unknown): m is Match => {
  if (!m || typeof m !== 'object') return false;
  const match = m as Record<string, unknown>;
  return (
    typeof match.id === 'string' &&
    typeof match.teamA === 'string' &&
    typeof match.teamB === 'string' &&
    typeof match.runId === 'number' &&
    typeof match.runSince === 'number'
  );
};

/** The last match list seen on this device, so the app still opens offline. */
function loadSaved(): SavedMatches | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SavedMatches | null;
    if (!raw || typeof raw.savedAt !== 'number' || !Array.isArray(raw.matches)) return null;
    const matches = raw.matches.filter(isMatch);
    return matches.length === raw.matches.length ? { savedAt: raw.savedAt, matches } : null;
  } catch {
    return null;
  }
}

function saveMatches(matches: Match[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ savedAt: Date.now(), matches } satisfies SavedMatches));
  } catch {
    // Private mode or a full store: offline matches just will not persist.
  }
}

export function useMatches() {
  const online = useOnline();
  // Offline at first paint: show the saved list straight away instead of a
  // loading box that can only fail. Online, wait for the fresh list.
  const [initial] = useState(() => (navigator.onLine ? null : loadSaved()));
  const [matches, setMatches] = useState<Match[] | null>(initial?.matches ?? null);
  const [error, setError] = useState('');
  /** When the list on screen was saved. Non-null only for a saved copy. */
  const [savedAt, setSavedAt] = useState<number | null>(initial?.savedAt ?? null);
  const lastWrite = useRef(0);
  const inFlight = useRef(false);

  const load = useCallback(() => {
    if (inFlight.current) return;
    inFlight.current = true;
    getMatches().then(
      (fresh) => {
        inFlight.current = false;
        setMatches(fresh);
        setSavedAt(null);
        setError('');
        if (Date.now() - lastWrite.current >= WRITE_GAP_MS) {
          lastWrite.current = Date.now();
          saveMatches(fresh);
        }
      },
      (err: Error) => {
        inFlight.current = false;
        // Offline (or the server is down): fall back to the saved list so
        // the home page and the match centre still render. Only a fan with
        // nothing saved sees the error box.
        const saved = loadSaved();
        if (saved) {
          setMatches(saved.matches);
          setSavedAt(saved.savedAt);
          setError('');
        } else {
          setError(err.message);
        }
      },
    );
  }, []);

  useEffect(load, [load]);
  // Coming back online refreshes the list, so a run that changed while
  // offline is picked up (new runId/runSince) without a manual reload.
  useEffect(() => {
    if (online) load();
  }, [online, load]);

  const reload = useCallback(() => {
    setError('');
    // Keep the list on screen while retrying; blanking it would also blank
    // a saved offline list that is still perfectly readable.
    load();
  }, [load]);

  return { matches, error, reload, savedAt, online };
}
