-- 0074: round 5.2, one sealing for every stored file and a key rotation for every sealed store (the owner's order of 9 Dec 2026; docs/records/SEALING.md).
--  * key_rotation: one row per key ring and target key, written by `pnpm keys:rotate` and `pnpm files:seal` (packages/kernel/src/key-rotation.ts) on the OWNER connection: a run of the re-seal is recorded,
--    a re-run carries on and is counted, and the row is 'complete' only when no record of the ring names any other key. An old key is recorded as retired only after that (retired_keys).
--    It holds key ids, counts and times only: never a key, a value or anything of a company. It is not a company table (a ring spans every company), so it has no row-level security, and the app role
--    is given nothing on it (the API and the worker never read or write it). Each company's own record of a run is its audit entries ('keys.*').
-- Nothing else changes in the schema: stored files are sealed in the object store itself (the header names the key), not in a column.

CREATE TABLE key_rotation (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose       text NOT NULL CHECK (purpose IN ('MFA', 'MAIL', 'LEARN', 'WA', 'FILE')),
  to_key        text NOT NULL CHECK (to_key ~ '^[A-Za-z0-9_-]{1,32}$'),
  status        text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'complete')),
  runs          integer NOT NULL DEFAULT 1 CHECK (runs >= 1),
  started_by    text NOT NULL CHECK (length(started_by) BETWEEN 1 AND 200),
  started_at    timestamptz NOT NULL DEFAULT now(),
  last_run_at   timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  counts        jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(counts::text) <= 4000),
  remaining     jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(remaining::text) <= 4000),
  retired_keys  text[] NOT NULL DEFAULT '{}',
  UNIQUE (purpose, to_key)
);
REVOKE ALL ON key_rotation FROM PUBLIC;

COMMENT ON TABLE key_rotation IS 'A key rotation of one key ring (or the one-time sealing of the stored files): which key it moves every sealed record to, its runs, and the old keys retired once nothing used them. Key ids and counts only.';
COMMENT ON COLUMN key_rotation.id IS 'Unique identifier of the row.';
COMMENT ON COLUMN key_rotation.purpose IS 'The key ring: MFA, MAIL, LEARN, WA or FILE. [security]';
COMMENT ON COLUMN key_rotation.to_key IS 'The id of the key every record is sealed with again (the active key); never the key itself. [security]';
COMMENT ON COLUMN key_rotation.status IS 'running until no record of the ring names another key; then complete.';
COMMENT ON COLUMN key_rotation.runs IS 'How many times the re-seal ran (a run that stopped is carried on by the next).';
COMMENT ON COLUMN key_rotation.started_by IS 'Who ran it (the operator''s command, a system actor). [security]';
COMMENT ON COLUMN key_rotation.started_at IS 'When the first run started (UTC).';
COMMENT ON COLUMN key_rotation.last_run_at IS 'When the latest run started (UTC).';
COMMENT ON COLUMN key_rotation.finished_at IS 'When the rotation was found complete (UTC).';
COMMENT ON COLUMN key_rotation.counts IS 'What the latest run did: records sealed again, plain files sealed, WhatsApp files moved, unreadable, older versions removed (counts only).';
COMMENT ON COLUMN key_rotation.remaining IS 'What still used another key after the latest run, by key id (counts only).';
COMMENT ON COLUMN key_rotation.retired_keys IS 'The old key ids recorded as retired after the rotation completed (then removed from the server). [security]';
