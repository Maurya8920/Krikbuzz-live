import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  getChat,
  getLeaderboard,
  getMyPredictions,
  sendChat,
  sendPrediction,
  type Bucket,
  type ChatMessage,
  type LeaderboardRow,
  type Prediction,
  type Session,
} from './api';
import type { LiveMessage } from './useMatchFeed';

const MAX_MESSAGES = 200;

/** Adds new messages without repeating any: our own message arrives twice. */
function mergeMessages(old: ChatMessage[], added: ChatMessage[]): ChatMessage[] {
  const byId = new Map([...old, ...added].map((message) => [message.id, message]));
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-MAX_MESSAGES);
}

interface Options {
  session: Session | null;
  onSessionExpired: () => void;
}

/** Predictions, chat and leaderboard of one match. */
export function useFans(matchId: string, { session, onSessionExpired }: Options) {
  const token = session?.token ?? null;
  const [predictions, setPredictions] = useState<Prediction[]>([]);
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [chatError, setChatError] = useState('');
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[] | null>(null);
  const [leaderboardError, setLeaderboardError] = useState('');

  const loadPredictions = useCallback(() => {
    if (!token) return;
    // Points are a bonus on screen, so a failed refresh stays quiet. The next over tries again.
    getMyPredictions(matchId, token).then(setPredictions, () => {});
  }, [matchId, token]);

  const reload = useCallback(() => {
    setChatError('');
    setLeaderboardError('');
    getChat(matchId).then(
      (loaded) => setMessages((old) => mergeMessages(old ?? [], loaded)),
      (err: Error) => setChatError(err.message),
    );
    getLeaderboard(matchId).then(setLeaderboard, (err: Error) => setLeaderboardError(err.message));
    loadPredictions();
  }, [matchId, loadPredictions]);

  // Chat has no replay, so load it again whenever the network or the tab comes back.
  useEffect(() => {
    reload();
    const onVisible = () => document.hidden || reload();
    window.addEventListener('online', reload);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', reload);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);

  const receive = useCallback(
    (message: LiveMessage) => {
      if (message.type === 'chat') setMessages((old) => mergeMessages(old ?? [], [message.message]));
      if (message.type === 'leaderboard') {
        setLeaderboard(message.leaderboard);
        loadPredictions();
      }
    },
    [loadPredictions],
  );

  /** Runs something that needs a login. If the login is too old, asks for a new one. */
  async function withLogin<T>(action: (token: string) => Promise<T>): Promise<T> {
    try {
      return await action(token ?? '');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSessionExpired();
      throw err;
    }
  }

  async function predict(innings: 1 | 2, over: number, bucket: Bucket): Promise<void> {
    const saved = await withLogin((t) => sendPrediction(matchId, t, { innings, over, bucket }));
    setPredictions((old) => [...old, saved]);
  }

  async function sendMessage(text: string): Promise<void> {
    const saved = await withLogin((t) => sendChat(matchId, t, text));
    setMessages((old) => mergeMessages(old ?? [], [saved]));
  }

  return {
    predictions,
    messages,
    chatError,
    leaderboard,
    leaderboardError,
    reload,
    receive,
    predict,
    sendMessage,
  };
}
