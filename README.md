# Krikbuzz Live

A live cricket match centre with AI. Full requirements: [SPEC.md](SPEC.md).

**Status: Day 1 of 5.** Database, signup and login, fan and admin roles, match list.
The live simulator, WebSocket, predictions, chat and AI are not built yet.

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
| `npm test` | Runs the API tests on `TEST_DATABASE_URL` |
| `npm run build` | Builds the website and the server |
| `npm start` | Runs the built app on one port (4000) |

## API

| Request | Access | Result |
|---|---|---|
| `GET /api/health` | Anyone | `{ "status": "ok" }` |
| `POST /api/auth/signup` | Anyone | `{ token, user }`, always a fan |
| `POST /api/auth/login` | Anyone | `{ token, user }` |
| `GET /api/matches` | Anyone | `{ matches }` |
| `GET /api/matches/:id/balls?since=<seq>` | Anyone | `{ balls }` after `seq`, in order |
| `POST /api/matches/:id/simulate` | Admin | 501 until Day 2 |

Errors look like `{ "error": "message" }`.

## Folders

```
server/migrations   Database tables (SQL)
server/src          Express API
server/test         API tests
client/src          React website
```

## Design choices

- `seq` never resets for a match. The demo match loops, so each loop has its own
  `run_id`. That lets a fan predict the same over again in the next loop.
- The user's role is read from the database on every protected request, not from
  the token, so removing an admin works immediately.
- The database itself blocks repeated balls and double predictions.

- The stadium image (`client/public/stadium.webp`) was generated for this project.
  All colors live in one place: `client/src/index.css`.

## Deploy on Render

Create a Web Service in the same region as your database.

- Build: `NPM_CONFIG_INCLUDE=dev npm run install:all && npm run build`
- Start: `npm run migrate && npm start`
- Environment: `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`
- Health check path: `/api/health`

`NPM_CONFIG_INCLUDE=dev` is needed because npm skips the build tools when
`NODE_ENV` is `production`.
