# Architecture

Status: end of Day 2. Predictions, chat and AI are planned, not built.

## Overview

```mermaid
flowchart LR
  Fan[Fan's browser<br>React] -- "REST /api" --> API[Express API]
  Fan <-- "WebSocket /ws" --> Hub[WebSocket hub]
  Sim[Match simulator] -- "1. save ball" --> DB[(Postgres)]
  Sim -- "2. publish ball" --> Hub
  API --> DB
  Hub -- "replay missed balls" --> DB
```

Everything runs in one Node.js process. The API, the hub and the simulator are
separate files that could be split later.

## How one ball travels

1. Every 2.5 seconds the simulator takes the next ball of its match plan.
2. It saves the ball in Postgres with the next `seq`.
3. Only after the save does the hub send it to every connected fan. A fan can
   never see a ball that the database does not have.
4. The browser adds the ball to its list and works out the score again.

## How reconnect works

The browser remembers the last `seq` it received and connects with `since=<seq>`.

1. The hub adds the client to the room first. New live balls wait in a queue.
2. It reads every ball after `since` from the database and sends them in order.
3. It sends the queued balls, skipping any `seq` the client already has.

If step 2 came before step 1, a ball bowled in between would be lost.

## Data model

| Table | Holds | Important rule |
|---|---|---|
| `users` | Email, password hash, role | Email is unique |
| `matches` | Teams and the current run | |
| `match_runs` | One row for each loop of the match, with its seed | The seed is never sent to a client |
| `balls` | Every ball with its `seq` | `UNIQUE (match_id, seq)` |
| `predictions` | Runs bucket for an over | One per fan, run, innings and over |
| `chat_messages` | Fan chat | |
| `schema_migrations` | Which SQL files have run | |

`over` starts at 0, so `over: 0` is the first over.

## Trade-offs

**The match plan comes from a seed.** The same seed always creates the same match.
After a restart the server reads the seed, counts the stored balls and continues
from the right place. No other state has to be saved.

**One scorecard function for server and browser.** `server/src/scorecard.ts` is used
by both, so their numbers cannot differ. The browser recalculates from about 240
balls each time, which is simple and fast enough.

**The match waits when nobody is watching.** After 10 minutes with no viewer and no
API request the simulator stops, and the next visitor starts it again at once. The
free Neon plan has 100 compute hours a month, and a match that never stops would use
them up in about 17 days. The health check does not count as a visitor.

**Only the last 10 runs of balls are kept.** This is about two hours of play. It
keeps the free database small and a replay from `since=0` quick.

**Two servers are safe, but not yet efficient.** If two servers bowl at the same time,
the unique `seq` lets only one save the ball. The other reads that ball from the
database and shows it to its own fans. This can add up to 2.5 seconds for those fans.
Redis pub/sub would remove the delay.

**Player names are invented**, so no real cricketer gets made-up scores.
