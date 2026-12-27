# Krikbuzz Live

A live cricket match centre with AI. Full requirements: [SPEC.md](SPEC.md).
How it works: [ARCHITECTURE.md](ARCHITECTURE.md).

**Live:** https://krikbuzz-live-10v9.onrender.com (free tier: the first visit
after a quiet spell can take up to a minute to wake up).

## Demo logins for evaluators

| Role | Email | Password |
|---|---|---|
| Fan | `fan@krikbuzz.live` | `fan12345` |
| Admin | `admin@krikbuzz.live` | `admin12345` |

These are public demo accounts created by `npm run seed`. They are not the
owner's accounts. The admin demo can call `POST /api/matches/demo/simulate`
(rate-limited to 1 ball per second).

## Feature status

| Feature | Status |
|---|---|
| M1 Auth and roles | Done |
| M2 Live feed and scorecard | Done |
| M3 Realtime and reconnect replay | Done |
| M4 Predictions and leaderboard | Done |
| M5 Fan chat | Done, with a word filter and AI moderation |
| M6 AI commentary and "Ask the match" | Done |
| M7 Mobile UI, loading and error states | Done |
| G2 AI innings summary with 3 highlights | Done |
| Bonus: installable PWA, offline scorecard | Done |
| Bonus: voice "Ask the match" | Done (browsers with speech recognition) |

## AI usage log

| Day | What AI did | What I did |
|---|---|---|
| 1 | Claude wrote the code, tests, UI and docs from the problem statement | Chose the UI style from a reference, set up Node, Neon (main and test branches) and GitHub, fixed environment problems, ran the migration, seed and tests |
| 2 | Claude wrote the simulator, WebSocket feed, scorecard, live UI, tests and docs | Added the update to the project, ran the migration, checked login and the live match in the browser, deployed to Render, ran the 50-fan load test on the live link (passed) |
| 3 | Claude wrote predictions, scoring, leaderboard, chat, word filter, UI, tests and docs | Added the update to the project, ran the tests, tested predictions and chat with two accounts, deployed to Render, tested the live app (this exposed a bug with two servers running together, which Claude then fixed) |
| 4 | Claude wrote the Gemini client, AI commentary, "Ask the match", AI moderation, UI, tests and docs |Created the Gemini key, added the update, ran the AI check and the tests, tried Ask the match and the commentary in the browser |
| 5 | Muse (Meta AI) wrote the code, tests and docs from a plan by Claude: stricter commentary, PWA with offline scorecard, innings summary, voice questions, demo logins | Added the Day 5 update, ran migrations and seed, ran the full test suite (218 passed) and AI check, pushed and deployed to Render, tested the live app and PWA install|

## Run it on your computer

You need Node.js 22 or newer and a [Neon](https://neon.com) Postgres database.

1. Run `npm install`.
2. Copy `.env.example` to `.env` and fill it in. `TEST_DATABASE_URL` must be a
   separate Neon branch, because the tests delete data.
   `GEMINI_API_KEY` is free from [Google AI Studio](https://aistudio.google.com). Without it
   the app runs, but with plain commentary and no AI.
3. Run `npm run migrate`, then `npm run seed`.
4. Start the API with `npm run dev:server` and, in a second terminal, the website
   with `npm run dev:client`. Open http://localhost:5173.

| Command | What it does |
|---|---|
| `npm test` | Runs the tests on `TEST_DATABASE_URL` |
| `npm run aicheck` | Makes a few real AI calls and prints the answers |
| `npm run build` | Builds the website and the server |
| `npm start` | Runs the built app on one port (4000) |
| `npm run loadtest -- <url>` | 50 fans watch a running server, then a reconnect test |

## API

| Request | Access | Result |
|---|---|---|
| `GET /api/health` | Anyone | `{ "status": "ok" }` |
| `POST /api/auth/signup` | Anyone | `{ token, user }`, always a fan |
| `POST /api/auth/login` | Anyone | `{ token, user }` |
| `GET /api/matches` | Anyone | `{ matches }` |
| `GET /api/matches/:id/balls?since=<seq>` | Anyone | `{ balls }` after `seq`, in order |
| `GET /api/matches/:id/scorecard` | Anyone | Full scorecard of the current run |
| `GET /api/matches/:id/summary` | Anyone | `{ summaries }`: headline + 3 highlights per finished innings |
| `POST /api/matches/:id/predictions` | Fan | `{innings, over, bucket}` gives `{ prediction }` |
| `GET /api/matches/:id/predictions/me` | Fan | `{ predictions }` of the current run |
| `GET /api/matches/:id/leaderboard` | Anyone | `{ leaderboard }`, best 50 fans |
| `POST /api/matches/:id/chat` | Fan | `{text}` gives `{ message }` |
| `GET /api/matches/:id/chat` | Anyone | `{ messages }`, newest 50 |
| `POST /api/matches/:id/ask` | Anyone | `{question}` gives `{ answer }` |
| `POST /api/matches/:id/simulate` | Admin | Bowls the next ball at once: `{ ball }` |
| WebSocket `/ws?matchId=<id>&since=<seq>` | Anyone | Missed balls first, then live balls |

Errors look like `{ "error": "message" }`. Without `since`, the WebSocket sends live balls only.

- `over` starts at 0, the same as `over` in a ball. During over 4 the next over is 5.
- A prediction gets 409 if the over has started or the fan already picked.
- Chat gets 429 after 5 messages in 10 seconds, and 422 for abuse.
- The WebSocket also sends `"type": "chat"`, `"type": "leaderboard"` and
  `"type": "summary"` messages.
- `POST /simulate` is rate-limited to 1 ball per second per admin (429 above).
- The app is an installable PWA: after a first online visit, the scorecard
  opens offline from the last saved balls ("Offline. Score from <time>").

## Folders

```
server/migrations   Database tables (SQL)
server/src          Express API, WebSocket hub, match simulator
server/scripts      Load test
server/test         Tests
client/src          React website
```

The stadium image (`client/public/stadium.webp`) was generated for this project. All
colors live in one place: `client/src/index.css`.

## Deploy on Render

Create a Web Service in the same region as your database.

- Build: `NPM_CONFIG_INCLUDE=dev npm run install:all && npm run build`
- Start: `npm run migrate && npm start`
- Environment: `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`
- Health check path: `/api/health`

`NPM_CONFIG_INCLUDE=dev` is needed because npm skips the build tools when
`NODE_ENV` is `production`.
