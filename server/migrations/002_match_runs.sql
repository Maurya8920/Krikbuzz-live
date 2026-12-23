-- One row for each loop of a simulated match. The seed decides every ball of
-- the run, so it must never be sent to a client: it would reveal the future.
CREATE TABLE match_runs (
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  run_id     INTEGER NOT NULL,
  seed       INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, run_id)
);
