/**
 * Checks the realtime rules on a running server:
 *   npm run loadtest -- https://your-app.onrender.com
 * 50 fans watch for 30 seconds. Then one fan leaves, comes back and must get
 * every missed ball in order.
 */
import WebSocket from 'ws';
import type { Ball } from '../src/scorecard.js';

const base = (process.argv[2] ?? 'http://localhost:4000').replace(/\/$/, '');
const CLIENTS = 50;
const WATCH_MS = 30_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function connect(since: number, onBall: (ball: Ball, at: number) => void): Promise<WebSocket> {
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`);
  ws.on('message', (data) => {
    const message = JSON.parse(String(data)) as Ball;
    if (message.type === 'ball') onBall(message, performance.now());
  });
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

async function latestSeq(): Promise<number> {
  const res = await fetch(`${base}/api/matches/demo/scorecard`);
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return ((await res.json()) as { lastSeq: number }).lastSeq;
}

const inOrder = (seqs: number[]) => seqs.every((seq, i) => i === 0 || seq === seqs[i - 1]! + 1);

console.log(`Testing ${base} with ${CLIENTS} fans for ${WATCH_MS / 1000} seconds...`);
await latestSeq(); // wakes a sleeping server
await wait(3_000);
const start = await latestSeq();
const received: Map<number, number>[] = Array.from({ length: CLIENTS }, () => new Map());
const sockets = await Promise.all(received.map((seen) => connect(start, (ball, at) => seen.set(ball.seq, at))));
const connectedAt = performance.now();
await wait(WATCH_MS);
const lastEverywhere = Math.min(...received.map((seen) => Math.max(start, ...seen.keys())));
sockets.forEach((ws) => ws.close());

let missing = 0;
let worstSpread = 0;
for (let seq = start + 1; seq <= lastEverywhere; seq++) {
  const times = received.map((seen) => seen.get(seq)).filter((t) => t !== undefined);
  missing += CLIENTS - times.length;
  // Balls replayed while connecting say nothing about live speed.
  if (Math.min(...times) > connectedAt) {
    worstSpread = Math.max(worstSpread, Math.max(...times) - Math.min(...times));
  }
}
const ordered = received.every((seen) => inOrder([...seen.keys()]));

const before: number[] = [];
const first = await connect(await latestSeq(), (ball) => before.push(ball.seq));
await wait(6_000);
first.close();
await wait(8_000);
const after: number[] = [];
const second = await connect(before.at(-1)!, (ball) => after.push(ball.seq));
await wait(4_000);
second.close();
const replayOk = after.length >= 3 && inOrder([...before, ...after]);

const balls = lastEverywhere - start;
console.log(`Balls sent to everyone:      ${balls}`);
console.log(`Missing balls:               ${missing}`);
console.log(`Correct order for every fan: ${ordered ? 'yes' : 'NO'}`);
console.log(`First to last fan, worst:    ${worstSpread.toFixed(0)} ms (limit 1000)`);
console.log(`Replay after reconnect:      ${replayOk ? 'ok' : 'FAILED'} (${after.length} balls)`);
const passed = balls >= 9 && missing === 0 && ordered && worstSpread < 1000 && replayOk;
console.log(passed ? 'PASSED' : 'FAILED');
process.exit(passed ? 0 : 1);
