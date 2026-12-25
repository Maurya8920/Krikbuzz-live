-- AI calls made per day, so we stop before the free limit does it for us.
-- In the database because the count must survive a restart.
CREATE TABLE ai_usage (
  day     DATE NOT NULL,
  feature TEXT NOT NULL,
  calls   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, feature)
);

-- Good AI lines, saved with {batter} and {bowler} in place of the names.
-- They are used again when the daily limit is reached or the AI is slow.
CREATE TABLE commentary_lines (
  id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind TEXT NOT NULL,
  line TEXT NOT NULL,
  UNIQUE (kind, line)
);
