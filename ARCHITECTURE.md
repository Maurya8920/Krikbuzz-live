# Architecture

Status: end of Day 5.

## Overview

```mermaid
flowchart LR
  Fan[Fan's browser<br>React] -- "REST /api" --> API[Express API]
  Fan <-- "WebSocket /ws" --> Hub[WebSocket hub]
  Sim[Match simulator] -- "1. save ball" --> DB[(Postgres)]
  Sim -- "2. publish ball" --> Hub
  API --> DB
  Hub -- "replay missed balls" --> DB
  Sim -- "next over, ahead of time" --> AI[Gemini]
  API -- "sort a question, check a chat message, word a summary" --> AI
  Fan -. "service worker: app shell only" .-> Cache[(Browser cache)]
  Fan -. "last match list + balls" .-> Local[(localStorage)]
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

## How predictions work

- **Lock:** one SQL statement checks that no ball of the over exists and saves the
  prediction. Fans see a ball only after it is saved, so nobody can know the first
  ball while the over still counts as open.
- **One per fan:** the database has a unique rule on fan, run, innings and over. Five
  requests at the same moment still save only one.
- **Scoring:** after the last ball of an over the server adds up its runs, extras
  included, and gives points to every prediction that has none. It also picks up older
  overs, so a crash delays points but never loses them. Scoring twice changes nothing.
- **Leaderboard:** points add up over every run of the match. After scoring, the new
  table goes to every connected fan.

## How chat works

1. Check the login and the length (1 to 300 characters).
2. Check the rate limit: 5 messages in any 10 seconds. Blocked messages count too.
3. Check for abuse with a list of English, Hindi and Hinglish words. It also catches
   spellings like "f.u.c.k" and "sh1t".
4. Ask the AI about messages that passed the list. If the AI does not answer within 4
   seconds, the list alone decides.
5. Save the message, then send it to every connected fan.

Chat is not replayed after a reconnect like balls are. The browser loads the newest 50
messages again instead.

## How the AI features work

One rule for all three: the AI can fail at any time, and the app must still work.

**Commentary**

1. The server knows the match plan, so it sends the next over to the AI while the current
   over is being bowled. That is one call for six balls.
2. The balls are sent in mixed order, with no score. The AI cannot hint at what comes next.
3. Every line is checked against its ball. A line is thrown away if it has the wrong runs, a
   wicket that did not happen, another player, a digit, or an invented detail such as a shot.
4. When the ball is bowled, its line is already in memory. The live feed never waits.
5. No fresh line? The server uses an earlier AI line for the same kind of ball with the new
   names, or a plain built-in sentence.

**Ask the match**

1. The AI only sorts the question into a form: topic, player, team and over. It understands
   English, Hindi and Hinglish.
2. Our code writes the answer from the stored balls. The AI never writes a number.
3. A topic that is not on the list gets a refusal. So does a player who is not in the match.
4. An order hidden in a question changes nothing, because the AI can only fill in the form.
5. If the AI is down, a keyword search handles common questions.

**Limits:** calls are counted per day in the database and stop before the free limit.
Commentary uses a different model from questions and chat, so it cannot use up their limit.
A model that fails rests for one minute.

**Innings summary (G2).** When an innings ends, our code calculates the facts
(score, top scorer, best bowler, biggest over, result) from the stored balls.
The AI only words them into a headline and 3 highlights. Every number and
player name in the AI text is checked against the facts; one wrong number and
the code-built wording is used instead. The summary is saved in
`innings_summaries` (one row per match, run and innings), sent to connected
fans as a `"summary"` WebSocket message, and the previous match's summary
stays visible as "Last match" after a new match starts. It has its own daily
AI budget, separate from commentary.

**Privacy:** chat messages and questions go to Google. No name, email or user id is sent, and
the chat box tells fans that AI checks messages.

## Data model

| Table | Holds | Important rule |
|---|---|---|
| `users` | Email, password hash, role | Email is unique |
| `matches` | Teams and the current run | |
| `match_runs` | One row for each loop of the match, with its seed | The seed is never sent to a client |
| `balls` | Every ball with its `seq` | `UNIQUE (match_id, seq)` |
| `predictions` | Runs bucket for an over | One per fan, run, innings and over |
| `chat_messages` | Fan chat | |
| `ai_usage` | AI calls per day | |
| `commentary_lines` | Good AI lines without names, to use again | |
| `innings_summaries` | Headline + 3 highlights per finished innings | PK (match, run, innings) |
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

This happens on every deploy, when the old and the new server overlap for a short time.
On Day 3 it caused a real bug: a starting server read the ball count and the last ball in
two queries, another server bowled in between, and the new one wrongly started a new
match. Now one query reads both, and a ball is saved only if its run is still current.

**Any future over can be predicted through the API.** The website offers only the next
over. An over that is never bowled gives no points.

**Commentary is not always fresh.** One new call for every over uses the free daily limit
after about 10 full matches. After that, fans see earlier AI lines again.

**"Ask the match" knows a fixed list of topics.** Free-form answers would cover more
questions, but could contain a wrong number. For a scorecard, being right matters more.

**The chat rate limit lives in memory.** It is fast and simple, but with two servers each
one would count separately. Redis would fix that together with the point above.

**The PWA caches the shell, never the API.** A service worker (production
only) caches the HTML, JS, CSS, font, stadium image and icons, so the app
opens offline and can be installed. It never caches `/api` or `/ws`: live
data must be live. Instead the browser saves the match list and the current
run's balls in localStorage (throttled, in try/catch) and rebuilds the
scorecard from them offline, labelled "Offline. Score from <time>".
Predict, chat and ask show an offline message instead of failing. On
reconnect the WebSocket continues from the last `seq` of the same run; if a
new run started meanwhile, the saved balls are dropped and replay starts from
the new run. `sw.js` and `index.html` are served with `Cache-Control:
no-cache` so a deploy is picked up at once.

**Voice questions are browser speech recognition** (`en-IN`), shown only
where supported. The transcript fills the question box; the fan still presses
Ask, so a misheard question is never sent by accident.

**Player names are invented**, so no real cricketer gets made-up scores.
