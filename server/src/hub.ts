import type { Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { getBallsSince } from './balls.js';
import type { Db } from './db.js';
import type { Ball } from './scorecard.js';

const HEARTBEAT_MS = 30_000;
/** A client this far behind is cut off. It reconnects and gets a replay instead. */
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;
const MAX_SEQ = 2_147_483_647;

interface Client {
  socket: WebSocket;
  lastSeq: number;
  /** Live balls that arrive during the replay wait here. null once the replay is done. */
  waiting: { seq: number; text: string }[] | null;
  alive: boolean;
}

/** Sends every ball, chat message and leaderboard to connected fans: /ws?matchId=<id>&since=<seq> */
export class Hub {
  private readonly rooms = new Map<string, Set<Client>>();
  private readonly wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    perMessageDeflate: false,
  });
  private readonly heartbeat: NodeJS.Timeout;

  constructor(
    private readonly db: Db,
    private readonly onViewer: (matchId: string) => void = () => {},
  ) {
    this.heartbeat = setInterval(() => this.checkConnections(), HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  attach(server: Server): void {
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => socket.destroy());
      this.accept(req.url ?? '', socket)
        .then((params) => {
          if (!params) return;
          this.wss.handleUpgrade(req, socket, head, (ws) => void this.join(ws, params.matchId, params.since));
        })
        .catch((err: Error) => {
          console.error('WebSocket connection failed:', err.message);
          reject(socket, '503 Service Unavailable');
        });
    });
  }

  viewers(matchId: string): number {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  broadcast(matchId: string, ball: Ball): void {
    const room = this.rooms.get(matchId);
    if (!room) return;
    // Turned into text once, not once per fan.
    const text = JSON.stringify(ball);
    for (const client of room) {
      if (client.waiting) client.waiting.push({ seq: ball.seq, text });
      else this.send(client, ball.seq, text);
    }
  }

  /** For chat and the leaderboard. These have no seq and are not replayed. */
  publish(matchId: string, message: object): void {
    const text = JSON.stringify(message);
    for (const { socket } of this.rooms.get(matchId) ?? []) {
      if (socket.readyState === WebSocket.OPEN) socket.send(text);
    }
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const room of this.rooms.values()) {
      for (const { socket } of room) socket.close(1001, 'Server restarting');
    }
  }

  private async accept(url: string, socket: Duplex): Promise<{ matchId: string; since: number | null } | null> {
    const { pathname, searchParams } = new URL(url, 'http://localhost');
    const matchId = searchParams.get('matchId');
    const sinceText = searchParams.get('since');
    // Without ?since= a client gets live balls only.
    const since = sinceText === null || sinceText === '' ? null : Number(sinceText);
    const badSince = since !== null && (!Number.isInteger(since) || since < 0 || since > MAX_SEQ);

    if (pathname !== '/ws') return reject(socket, '404 Not Found');
    if (!matchId || badSince) return reject(socket, '400 Bad Request');
    const { rowCount } = await this.db.query('SELECT 1 FROM matches WHERE id = $1', [matchId]);
    if (!rowCount) return reject(socket, '404 Not Found');
    return { matchId, since };
  }

  private async join(socket: WebSocket, matchId: string, since: number | null): Promise<void> {
    const client: Client = { socket, lastSeq: since ?? 0, waiting: [], alive: true };
    const room = this.rooms.get(matchId) ?? new Set<Client>();
    this.rooms.set(matchId, room);

    socket.on('pong', () => (client.alive = true));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      room.delete(client);
      if (room.size === 0 && this.rooms.get(matchId) === room) this.rooms.delete(matchId);
    });

    // Order matters. Join first so new balls start waiting, then read the old ones.
    // The other way round, a ball bowled in between would be lost.
    room.add(client);
    this.onViewer(matchId);
    try {
      if (since !== null) await this.replay(client, matchId, since);
      for (const { seq, text } of client.waiting ?? []) this.send(client, seq, text);
      client.waiting = null;
    } catch (err) {
      console.error('Replay failed:', (err as Error).message);
      socket.close(1011, 'Replay failed');
    }
  }

  private async replay(client: Client, matchId: string, since: number): Promise<void> {
    const missed = await getBallsSince(this.db, matchId, since);
    if (missed.length === 0) {
      // A since from the future (an old database, for example) must not block live balls.
      const { rows } = await this.db.query<{ max: number }>(
        'SELECT COALESCE(max(seq), 0) AS max FROM balls WHERE match_id = $1',
        [matchId],
      );
      client.lastSeq = Math.min(since, rows[0]!.max);
    }
    for (const ball of missed) this.send(client, ball.seq, JSON.stringify(ball));
  }

  /** Skips any ball the client already has, so nothing is ever sent twice. */
  private send(client: Client, seq: number, text: string): void {
    if (seq <= client.lastSeq || client.socket.readyState !== WebSocket.OPEN) return;
    if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      client.socket.terminate();
      return;
    }
    client.lastSeq = seq;
    client.socket.send(text);
  }

  private checkConnections(): void {
    for (const room of this.rooms.values()) {
      for (const client of room) {
        if (!client.alive) {
          client.socket.terminate();
          continue;
        }
        client.alive = false;
        client.socket.ping();
      }
    }
  }
}

function reject(socket: Duplex, status: string): null {
  if (!socket.destroyed) socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  return null;
}
