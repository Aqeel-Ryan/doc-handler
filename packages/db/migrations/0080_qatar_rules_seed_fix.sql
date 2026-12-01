-- 0080_qatar_rules_seed_fix: additive. Migration 0075 meant to give every existing company the four migrated Qatar rules (unverified), but it read the tenant list through a table
-- the owner role cannot see without a tenant context (row-level security), so it created none. This does it from tenant_directory, which has no such restriction, and only for companies
-- that have no migrated set yet. Same content and provenance as 0075: docs/records/QATAR-RULES-PROVENANCE.md. Rollback: packages/db/rollback/0080_qatar_rules_seed_fix.down.sql.
ALTER TABLE customs_rule NO FORCE ROW LEVEL SECURITY;
ALTER TABLE customs_rule_set NO FORCE ROW LEVEL SECURITY;
WITH sets AS (
  INSERT INTO customs_rule_set (tenant_id, name, version, source_note, file_sha256, rows, active, uploaded_by, kind)
  SELECT d.tenant_id, 'Qatar import documents (migrated from the built-in rules)', 'built-in as of 2026-11-20',
         'Moved out of packages/module-requirements/src/jurisdictions.ts (first added in commit 228f5d5, 2026-10-18). UNVERIFIED: confirm each rule. See docs/records/QATAR-RULES-PROVENANCE.md.',
         encode(sha256(convert_to('builtin-qatar-import-v1:' || d.tenant_id::text, 'UTF8')), 'hex'), 4, true, 'system:migration-0080', 'migrated'
  FROM tenant_directory d WHERE NOT EXISTS (SELECT 1 FROM customs_rule_set s WHERE s.tenant_id = d.tenant_id AND s.kind = 'migrated')
  RETURNING id, tenant_id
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
