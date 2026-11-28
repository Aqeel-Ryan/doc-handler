-- The Arabic description of a goods line is a draft until a declarant confirms it. Where it came from is kept.
-- Additive only. Rollback: packages/db/rollback/0119_arabic_status.down.sql.
ALTER TABLE declaration_line
  ADD COLUMN arabic_status text CHECK (arabic_status IS NULL OR arabic_status IN ('draft', 'confirmed')),
  ADD COLUMN arabic_source text CHECK (arabic_source IS NULL OR arabic_source IN ('person', 'library', 'model'));
