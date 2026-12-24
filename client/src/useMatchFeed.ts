import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, LeaderboardRow } from './api';
import { buildScorecard, type Ball, type Scorecard } from './cricket';

/** A ball comes every 2.5 seconds, so silence this long means the connection is dead. */
const SILENCE_MS = 10_000;
/** A tab nobody looks at stops listening, so the server can rest. */
const HIDDEN_MS = 60_000;

/** Everything on the live connection that is not a ball. */
export type LiveMessage =
  | { type: 'chat'; message: ChatMessage }
  | { type: 'leaderboard'; leaderboard: LeaderboardRow[] };

export type FeedStatus = 'connecting' | 'live' | 'reconnecting';

export interface Feed {
  /** Balls of the current run only, oldest first. */
  balls: Ball[];
  card: Scorecard;
  status: FeedStatus;
}

/** Live balls of a match. After a network drop it asks only for the balls it missed. */
export function useMatchFeed(
  matchId: string,
  runSince: number,
  onMessage?: (message: LiveMessage) => void,
): Feed {
  const handler = useRef(onMessage);
  useEffect(() => {
    handler.current = onMessage;
  });
  const [balls, setBalls] = useState<Ball[]>([]);
  const [status, setStatus] = useState<FeedStatus>('connecting');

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
        const all = [...old, ...batch];
        const runId = all[all.length - 1]?.runId;
        return all.filter((ball) => ball.runId === runId);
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
        const message = JSON.parse(event.data) as Ball | LiveMessage;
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
  }, [matchId, runSince]);

  const card = useMemo(() => buildScorecard(balls), [balls]);
  return { balls, card, status };
}
