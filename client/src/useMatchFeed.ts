import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, LeaderboardRow } from './api';
import { buildScorecard, type Ball, type Scorecard } from './cricket';
import { useOnline } from './useOnline';

/** A ball comes every 2.5 seconds, so silence this long means the connection is dead. */
const SILENCE_MS = 10_000;
/** A tab nobody looks at stops listening, so the server can rest. */
const HIDDEN_MS = 60_000;
/** Persist the scorecard at most this often; a flush on hide covers the rest. */
const WRITE_GAP_MS = 2_000;

/** Everything on the live connection that is not a ball. */
export type LiveMessage =
  | { type: 'chat'; message: ChatMessage }
  | { type: 'leaderboard'; leaderboard: LeaderboardRow[] }
  /** A new innings summary exists; refetch it. Extra fields are ignored. */
  | { type: 'summary'; runId?: number; innings?: number };

export type FeedStatus = 'connecting' | 'live' | 'reconnecting';

export interface Feed {
  /** Balls of the current run only, oldest first. */
  balls: Ball[];
  card: Scorecard;
  status: FeedStatus;
  /** True while the browser reports no network connection. */
  offline: boolean;
  /** When the balls on screen were last saved on this device. null: never. */
  savedAt: number | null;
}

const snapshotKey = (matchId: string) => `krikbuzz-scorecard-${matchId}`;

interface Snapshot {
  savedAt: number;
  runId: number;
  balls: Ball[];
}

/**
 * The last scorecard seen for this match, so an offline fan still gets the
 * score. A snapshot from another run is discarded: if the run changed while
 * offline, the saved balls belong to a match that is already over, and the
 * feed restarts from runSince instead. Anything malformed is ignored.
 */
function loadSnapshot(matchId: string, runId: number, runSince: number): Snapshot | null {
  try {
    const raw = JSON.parse(localStorage.getItem(snapshotKey(matchId)) ?? 'null') as
      | (Partial<Snapshot> & { balls?: Ball[] })
      | null;
    if (!raw || typeof raw.savedAt !== 'number' || !Array.isArray(raw.balls)) return null;
    // Older snapshots have no runId of their own; their balls carry it.
    if (typeof raw.runId === 'number' && raw.runId !== runId) return null;
    const balls = raw.balls
      .filter(
        (b) =>
          b && b.type === 'ball' && typeof b.seq === 'number' && b.seq > runSince && b.runId === runId,
      )
      .sort((a, b) => a.seq - b.seq);
    if (balls.length === 0) return null;
    return { savedAt: raw.savedAt, runId, balls };
  } catch {
    return null;
  }
}

function saveSnapshot(matchId: string, balls: Ball[]): number | null {
  const last = balls.at(-1);
  if (!last) return null;
  const savedAt = Date.now();
  try {
    localStorage.setItem(
      snapshotKey(matchId),
      JSON.stringify({ savedAt, runId: last.runId, balls } satisfies Snapshot),
    );
    return savedAt;
  } catch {
    // Private mode or a full store: offline scores just will not persist.
    return null;
  }
}

/**
 * Live balls of a match.
 *
 * Reconnects in the same run continue from the last seq received, so no
 * ball is missed or repeated. If the run changed while offline, the match
 * list refresh brings a new runId/runSince: the old snapshot is dropped and
 * the feed restarts from runSince, replaying the whole new run. (If the
 * list has not refreshed yet, the replay from the old runSince still ends
 * in the new run, and the merge below keeps only the newest run's balls.)
 */
export function useMatchFeed(
  matchId: string,
  runId: number,
  runSince: number,
  onMessage?: (message: LiveMessage) => void,
): Feed {
  const handler = useRef(onMessage);
  useEffect(() => {
    handler.current = onMessage;
  });
  const offline = !useOnline();

  // Start from the saved scorecard: it is what an offline fan sees, and the
  // live replay below merges over it ball by ball once connected.
  const [runKey, setRunKey] = useState(`${matchId}:${runId}:${runSince}`);
  const [snapshot, setSnapshot] = useState(() => loadSnapshot(matchId, runId, runSince));
  const [balls, setBalls] = useState<Ball[]>(snapshot?.balls ?? []);
  const [status, setStatus] = useState<FeedStatus>('connecting');
  const [savedAt, setSavedAt] = useState<number | null>(snapshot?.savedAt ?? null);

  // The run changed under us (match list refreshed after a reconnect):
  // reset to that run's saved scorecard, usually empty, before painting.
  const nextRunKey = `${matchId}:${runId}:${runSince}`;
  if (nextRunKey !== runKey) {
    const next = loadSnapshot(matchId, runId, runSince);
    setRunKey(nextRunKey);
    setSnapshot(next);
    setBalls(next?.balls ?? []);
    setSavedAt(next?.savedAt ?? null);
    setStatus('connecting');
  }

  // Throttled persistence: at most one localStorage write per WRITE_GAP_MS,
  // plus a flush when the tab hides or closes so the last balls survive.
  const latestBalls = useRef(balls);
  latestBalls.current = balls;
  // Seq of the newest ball already persisted, so loading a snapshot does not
  // re-save it with a fresh (wrong) timestamp.
  const persistedSeq = useRef(0);
  const lastWrite = useRef(0);
  const writeTimer = useRef(0);

  const persist = useCallback(() => {
    writeTimer.current = 0;
    const current = latestBalls.current;
    const last = current.at(-1);
    if (!last || last.seq <= persistedSeq.current) return;
    persistedSeq.current = last.seq;
    lastWrite.current = Date.now();
    const at = saveSnapshot(matchId, current);
    if (at) setSavedAt(at);
  }, [matchId]);

  // A new run's snapshot counts as already persisted, same as the first one.
  useEffect(() => {
    persistedSeq.current = snapshot?.balls.at(-1)?.seq ?? 0;
  }, [snapshot]);

  useEffect(() => {
    const last = balls.at(-1);
    if (!last || last.seq <= persistedSeq.current || writeTimer.current) return;
    const wait = WRITE_GAP_MS - (Date.now() - lastWrite.current);
    if (wait <= 0) persist();
    else writeTimer.current = window.setTimeout(persist, wait);
  }, [balls, persist]);

  useEffect(() => {
    const flushOnHide = () => {
      if (document.hidden) persist();
    };
    document.addEventListener('visibilitychange', flushOnHide);
    window.addEventListener('pagehide', persist);
    return () => {
      document.removeEventListener('visibilitychange', flushOnHide);
      window.removeEventListener('pagehide', persist);
      clearTimeout(writeTimer.current);
      writeTimer.current = 0;
      persist();
    };
  }, [persist]);

  useEffect(() => {
    let lastSeq = runSince;
    let socket: WebSocket | null = null;
    let failures = 0;
    let retryTimer = 0;
    let silenceTimer = 0;
    let hiddenTimer = 0;
    let flushTimer = 0;
    let incoming: Ball[] = [];

    // A replay can bring 200 balls at once. Draw them together, not one by one.
    function flush() {
      flushTimer = 0;
      const batch = incoming;
      incoming = [];
      setBalls((old) => {
        // Merge by seq: the replay overlaps any saved snapshot on screen,
        // and the server's copy of a ball always wins over the saved one.
        // Only the newest run survives, so a run that rolled over while
        // offline replaces the old scorecard instead of mixing with it.
        const bySeq = new Map(old.map((ball) => [ball.seq, ball]));
        for (const ball of batch) bySeq.set(ball.seq, ball);
        const all = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
        const newestRun = all[all.length - 1]?.runId;
        return all.filter((ball) => ball.runId === newestRun);
      });
      setStatus('live');
    }

    function listenForSilence() {
      clearTimeout(silenceTimer);
      silenceTimer = window.setTimeout(reconnect, SILENCE_MS);
    }

    function disconnect() {
      clearTimeout(retryTimer);
      clearTimeout(silenceTimer);
      const old = socket;
      socket = null;
      old?.close();
    }

    function connect() {
      disconnect();
      const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(
        `${protocol}://${location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeq}`,
      );
      socket = ws;
      listenForSilence();
      ws.onmessage = (event) => {
        if (socket !== ws) return;
        let message: Ball | LiveMessage;
        try {
          message = JSON.parse(event.data) as Ball | LiveMessage;
        } catch {
          return; // One malformed frame must not kill the feed.
        }
        if (message.type !== 'ball') {
          handler.current?.(message);
          return;
        }
        if (message.seq <= lastSeq) return;
        lastSeq = message.seq;
        failures = 0;
        incoming.push(message);
        flushTimer ||= window.setTimeout(flush, 30);
        listenForSilence();
      };
      ws.onclose = () => {
        if (socket === ws) reconnect();
      };
    }

    function reconnect() {
      disconnect();
      setStatus((old) => (old === 'connecting' ? old : 'reconnecting'));
      // 1s, 2s, 4s, then 8s, plus a little luck so fans do not all return together.
      const delay = Math.min(8000, 1000 * 2 ** failures++) + Math.random() * 500;
      retryTimer = window.setTimeout(connect, delay);
    }

    function onOnline() {
      failures = 0;
      connect();
    }
    function onVisibility() {
      clearTimeout(hiddenTimer);
      if (document.hidden) hiddenTimer = window.setTimeout(disconnect, HIDDEN_MS);
      else if (!socket) onOnline();
    }

    connect();
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disconnect();
      clearTimeout(flushTimer);
      clearTimeout(hiddenTimer);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [matchId, runId, runSince]);

  const card = useMemo(() => buildScorecard(balls), [balls]);
  return { balls, card, status, offline, savedAt };
}
