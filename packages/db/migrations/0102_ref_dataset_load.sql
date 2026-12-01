-- 0102_ref_dataset_load: ADDITIVE. One row per run of a reference-data import (the UN/LOCODE table): where it came from, which version, the file's checksum and what it changed.
-- A run that changes nothing is still logged, so "when was it last loaded, from what" always has an answer.
-- Rollback: packages/db/rollback/0102_ref_dataset_load.down.sql.
CREATE TABLE ref_dataset_load (
  id            bigserial PRIMARY KEY,
  dataset       text NOT NULL,
  version       text NOT NULL,
  source_url    text NOT NULL,
  source_sha256 text NOT NULL,
  rows_read     integer NOT NULL,
  rows_added    integer NOT NULL,
  rows_changed  integer NOT NULL,
  rows_skipped  integer NOT NULL,
  note          text,
  loaded_at     timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON ref_dataset_load TO marsa_app;
