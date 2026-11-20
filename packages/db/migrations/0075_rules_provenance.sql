-- 0075_rules_provenance: additive (new columns; one CHECK relaxed). Nothing dropped, no row changed except as described.
-- The Qatar import requirements that used to be hard-coded in module-requirements/src/jurisdictions.ts become ROWS in the same rules store as the company's uploaded CSVs
-- (customs_rule), one set per existing company, marked verification = 'unverified' until a person confirms them (verified_by / verified_at).
-- Provenance of those four rules: docs/records/QATAR-RULES-PROVENANCE.md. New companies start with no rules: they upload their own.
-- * customs_rule: country, free_zone, rule_key, label, satisfied_by (document types that satisfy it), basis, provenance, verification, verified_by, verified_at;
--   hs_prefix may now be empty (goods-independent rule for a country).
-- * customs_rule_set.kind: 'upload' or 'migrated'.
-- Rows uploaded earlier are the company's own: they are recorded as verified by whoever uploaded them, at the time.
-- Rollback: packages/db/rollback/0075_rules_provenance.down.sql.

ALTER TABLE customs_rule_set ADD COLUMN kind text NOT NULL DEFAULT 'upload' CHECK (kind IN ('upload', 'migrated'));
ALTER TABLE customs_rule
  ADD COLUMN country      text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  ADD COLUMN free_zone    boolean,
  ADD COLUMN rule_key     text CHECK (rule_key IS NULL OR rule_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  ADD COLUMN label        text CHECK (label IS NULL OR length(label) <= 120),
  ADD COLUMN satisfied_by text[] NOT NULL DEFAULT '{}',
  ADD COLUMN basis        text CHECK (basis IS NULL OR length(basis) <= 500),
  ADD COLUMN provenance   text CHECK (provenance IS NULL OR length(provenance) <= 500),
  ADD COLUMN verification text NOT NULL DEFAULT 'verified' CHECK (verification IN ('verified', 'unverified')),
  ADD COLUMN verified_by  text,
  ADD COLUMN verified_at  timestamptz;
ALTER TABLE customs_rule DROP CONSTRAINT customs_rule_hs_prefix_check;
ALTER TABLE customs_rule ADD CONSTRAINT customs_rule_hs_prefix_check CHECK (hs_prefix ~ '^[0-9]{0,12}$');
GRANT UPDATE (verification, verified_by, verified_at) ON customs_rule TO marsa_app;
CREATE INDEX customs_rule_country_idx ON customs_rule (tenant_id, country) WHERE country IS NOT NULL;

-- the owner role is subject to FORCE RLS: toggled around the data steps, as in the rollbacks
ALTER TABLE customs_rule NO FORCE ROW LEVEL SECURITY;
ALTER TABLE customs_rule_set NO FORCE ROW LEVEL SECURITY;
UPDATE customs_rule r SET verified_by = s.uploaded_by, verified_at = s.uploaded_at FROM customs_rule_set s WHERE s.id = r.rule_set_id;

-- the migration of the built-in Qatar import rules: one set per company, four rows, UNVERIFIED
WITH sets AS (
  INSERT INTO customs_rule_set (tenant_id, name, version, source_note, file_sha256, rows, active, uploaded_by, kind)
  SELECT t.id, 'Qatar import documents (migrated from the built-in rules)', 'built-in as of 2026-11-20',
         'Moved out of packages/module-requirements/src/jurisdictions.ts (first added in commit 228f5d5, 2026-10-18). UNVERIFIED: confirm each rule. See docs/records/QATAR-RULES-PROVENANCE.md.',
         encode(sha256(convert_to('builtin-qatar-import-v1:' || t.id::text, 'UTF8')), 'hex'), 4, true, 'system:migration-0075', 'migrated'
  FROM tenant t RETURNING id, tenant_id
)
INSERT INTO customs_rule (tenant_id, rule_set_id, hs_prefix, direction, regime, documents, permits, note, source_line, country, free_zone, rule_key, label, satisfied_by, basis, provenance, verification)
SELECT s.tenant_id, s.id, '', 'import', 'any', ARRAY[v.label], '{}', NULL, v.line, 'QA', false, v.key, v.label, v.satisfied, v.basis,
       'Built-in rule in jurisdictions.ts (commit 228f5d5). The basis text names the Al Nadeeb import declaration; no primary source document is in the repository.', 'unverified'
FROM sets s CROSS JOIN (VALUES
  (1, 'commercial_invoice',     'Commercial invoice',     ARRAY['commercial_invoice'],     'Al Nadeeb import declaration: commercial invoice (attestation may be required by origin).'),
  (2, 'packing_list',           'Packing list',           ARRAY['packing_list'],           'Al Nadeeb import declaration: packing list.'),
  (3, 'certificate_of_origin',  'Certificate of origin',  ARRAY['certificate_of_origin'],  'Al Nadeeb import declaration: certificate of origin (attestation may be required by origin).'),
  (4, 'bill_of_lading',         'Bill of lading',         ARRAY['final_bill_of_lading'],   'Transport document of title required for release and for the customs declaration.')
) AS v(line, key, label, satisfied, basis);

ALTER TABLE customs_rule FORCE ROW LEVEL SECURITY;
ALTER TABLE customs_rule_set FORCE ROW LEVEL SECURITY;
