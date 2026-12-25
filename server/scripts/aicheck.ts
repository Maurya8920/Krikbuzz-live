/** Makes a few real AI calls and shows the result: npm run aicheck */
import '../src/env.js';
import { createAsk } from '../src/ai/ask.js';
import { CommentaryWriter } from '../src/ai/commentary.js';
import { createGemini, type Ai } from '../src/ai/gemini.js';
import { createModerator } from '../src/ai/moderate.js';
import type { Db } from '../src/db.js';
import { generateMatch, SQUADS } from '../src/simulator/engine.js';

const apiKey = process.env.GEMINI_API_KEY?.trim();
if (!apiKey) {
  console.error('GEMINI_API_KEY is missing. Add it to .env first.');
  process.exit(1);
}
let failures = 0;
const gemini = createGemini({ apiKey });
const ai: Ai = async (request) => {
  const result = await gemini(request);
  if (!result.ok && result.reason === 'unavailable') failures += 1;
  return result;
};

console.log('Commentary');
const noDb = { query: async () => ({ rows: [] }) } as unknown as Db;
const writer = new CommentaryWriter(noDb, ai);
const plan = generateMatch(7, SQUADS.teamA, SQUADS.teamB).slice(0, 8);
await writer.prepare(1, plan, 0);
plan.forEach((ball, i) => console.log(`  ${writer.lineFor(1, i, ball)}`));

console.log('\nAsk the match');
const understand = createAsk(ai);
for (const question of ['Who is the top scorer?', 'sabse zyada wicket kisne liye?', 'What is the capital of France?']) {
  const { topic } = await understand(question, { teamA: 'India', teamB: 'Australia' });
  console.log(`  ${question} -> ${topic}`);
}

console.log('\nModeration');
const isAbusive = createModerator(ai);
for (const text of ['Kya shot tha bhai!', 'You are a worthless idiot, get lost']) {
  console.log(`  ${text} -> ${(await isAbusive(text)) ? 'blocked' : 'allowed'}`);
}

console.log(failures ? `\nFAILED: ${failures} AI calls did not work. See the errors above.` : '\nAI WORKS');
process.exit(failures ? 1 : 0);
