# Krikbuzz Live

A live cricket match centre with AI. Full requirements: [SPEC.md](SPEC.md).
How it works: [ARCHITECTURE.md](ARCHITECTURE.md).

## Feature status

| Feature | Status |
|---|---|
| M1 Auth and roles | Done |
| M2 Live feed and scorecard | Done |
| M3 Realtime and reconnect replay | Done |
| M4 Predictions and leaderboard | Not started |
| M5 Fan chat | Not started |
| M6 AI commentary and "Ask the match" | Not started |
| M7 Mobile UI, loading and error states | Done for the pages built so far |

## AI usage log

| Day | What AI did | What I did |
|---|---|---|
| 1 | Claude wrote the code, tests, UI and docs from the problem statement | Chose the UI style from a reference, set up Node, Neon (main and test branches) and GitHub, fixed environment problems, ran the migration, seed and tests |
| 2 | Claude wrote the simulator, WebSocket feed, scorecard, live UI, tests and docs | Added the update to the project, ran the migration, checked login and the live match in the browser, deployed to Render, ran the 50-fan load test on the live link (passed) |

## Run it on your computer

You need Node.js 22 or newer and a [Neon](https://neon.com) Postgres database.

1. Run `npm install`.
2. Copy `.env.example` to `.env` and fill it in. `TEST_DATABASE_URL` must be a
   separate Neon branch, because the tests delete data.
3. Run `npm run migrate`, then `npm run seed`.
4. Start the API with `npm run dev:server` and, in a second terminal, the website
   with `npm run dev:client`. Open http://localhost:5173.

| Command | What it does |
|---|---|
| `npm test` | Runs the tests on `TEST_DATABASE_URL` |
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
| `POST /api/matches/:id/simulate` | Admin | Bowls the next ball at once: `{ ball }` |
| WebSocket `/ws?matchId=<id>&since=<seq>` | Anyone | Missed balls first, then live balls |

Errors look like `{ "error": "message" }`. Without `since`, the WebSocket sends live balls only.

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
- Environment: `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`
- Health check path: `/api/health`

`NPM_CONFIG_INCLUDE=dev` is needed because npm skips the build tools when
`NODE_ENV` is `production`.