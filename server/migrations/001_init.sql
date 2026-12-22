CREATE TABLE users (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE matches (
  id             TEXT PRIMARY KEY,
  team_a         TEXT NOT NULL,
  team_b         TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('upcoming', 'live', 'completed')),
  -- The demo match loops forever. Each loop is a new run.
  current_run_id INTEGER NOT NULL DEFAULT 1,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE balls (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  run_id       INTEGER NOT NULL,
  -- seq never resets, even when the match loops.
  seq          INTEGER NOT NULL CHECK (seq > 0),
  innings      SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  over         SMALLINT NOT NULL CHECK (over >= 0),
  ball_in_over SMALLINT NOT NULL CHECK (ball_in_over > 0),
  batter       TEXT NOT NULL,
  non_striker  TEXT NOT NULL,
  bowler       TEXT NOT NULL,
  runs_bat     SMALLINT NOT NULL DEFAULT 0 CHECK (runs_bat >= 0),
  extras       SMALLINT NOT NULL DEFAULT 0 CHECK (extras >= 0),
  extra_type   TEXT CHECK (extra_type IN ('wide', 'noball', 'bye', 'legbye')),
  is_legal     BOOLEAN NOT NULL DEFAULT TRUE,
  is_wicket    BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type  TEXT,
  player_out   TEXT,
  commentary   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, seq),
  -- Wides and no-balls are never legal; every other ball is.
  CHECK (is_legal = (extra_type IS NULL OR extra_type NOT IN ('wide', 'noball')))
);
CREATE INDEX balls_run_idx ON balls (match_id, run_id, innings, over);

CREATE TABLE predictions (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  run_id     INTEGER NOT NULL,
  innings    SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  over       SMALLINT NOT NULL CHECK (over >= 0),
  bucket     TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  -- NULL until the over is finished and scored.
  points     SMALLINT CHECK (points IN (0, 3, 10)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, run_id, innings, over)
);
CREATE INDEX predictions_over_idx ON predictions (match_id, run_id, innings, over);

CREATE TABLE chat_messages (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX chat_match_idx ON chat_messages (match_id, id DESC);
