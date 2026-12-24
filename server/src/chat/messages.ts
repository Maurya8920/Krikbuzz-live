import type { Db } from '../db.js';

export interface ChatMessage {
  id: number;
  userId: number;
  name: string;
  text: string;
  createdAt: string;
}

export const MAX_CHAT_LENGTH = 300;

export async function saveChatMessage(
  db: Db,
  matchId: string,
  user: { id: number; name: string },
  text: string,
): Promise<ChatMessage> {
  const { rows } = await db.query<{ id: number; createdAt: string }>(
    `INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3)
     RETURNING id::int AS id, created_at AS "createdAt"`,
    [matchId, user.id, text],
  );
  return { id: rows[0]!.id, userId: user.id, name: user.name, text, createdAt: rows[0]!.createdAt };
}

/** The newest 50 messages, oldest first. */
export async function getChatMessages(db: Db, matchId: string): Promise<ChatMessage[]> {
  const { rows } = await db.query<ChatMessage>(
    `SELECT c.id::int AS id, c.user_id::int AS "userId", u.name, c.text, c.created_at AS "createdAt"
     FROM chat_messages c JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT 50`,
    [matchId],
  );
  return rows.reverse();
}
