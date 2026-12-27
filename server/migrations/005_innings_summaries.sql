-- One summary per finished innings. Facts are counted from the stored balls;
-- only the wording may come from the AI, after a number-and-name check.
-- source says whether the wording passed that check ('ai') or is the plain
-- code-built template ('template'). The team is not stored: it follows from
-- the match, run and innings (see battingTeam in scorecard.ts).
CREATE TABLE innings_summaries (
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  run_id     INTEGER NOT NULL,
  innings    SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  headline   TEXT NOT NULL,
  highlights JSONB NOT NULL,
  source     TEXT NOT NULL DEFAULT 'template' CHECK (source IN ('ai', 'template')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, run_id, innings)
);
