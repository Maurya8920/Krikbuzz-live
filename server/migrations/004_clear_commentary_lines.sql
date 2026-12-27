-- Saved commentary lines were written before the stricter faithfulness check
-- (no invented defending/blocking/leaving/beaten/appeals/pressure and so on).
-- Clear the bank so old lines that would fail the new check are never served
-- again; fresh lines are saved as matches are played.
DELETE FROM commentary_lines;
