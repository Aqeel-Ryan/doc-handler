-- 0047: the margin on a shipment is Sales' own decision, confirmed per shipment (the company default is only where the field starts).
-- It is kept on the job with the partner quote it was confirmed FOR (choosing another quote means confirming again), who confirmed it, when, and an
-- optional note for Accounts. Accounts sees it; the haulage re-bill uses it.
-- Rollback: packages/db/rollback/0047_shipment_margin.down.sql.
ALTER TABLE job
  ADD COLUMN margin_pct      numeric CHECK (margin_pct >= 0 AND margin_pct < 100),
  ADD COLUMN margin_quote_id uuid,
  ADD COLUMN margin_set_by   text,
  ADD COLUMN margin_set_at   timestamptz,
  ADD COLUMN margin_note     text CHECK (margin_note IS NULL OR length(margin_note) <= 500);
