-- Pre-Phase 10: expected-document deadlines, and an export declaration kind.
-- * doc_deadline_rule: per company, "document type X is expected by (an anchor) minus N hours". The anchor is a cut-off or date on the shipment (si_cutoff, vgm_cutoff, etd, ...) or the time of a
--   recorded milestone ('milestone:gate_in'). A rule starts DISABLED; a company switches it on. When the document is still not on the shipment, a task is raised and a draft chase is written to the
--   customer (never sent). doc_deadline_hit records that a rule fired for a shipment, once.
-- * customs_declaration.kind gains 'export' (the check is widened; no row changes).
-- Rollback: packages/db/rollback/0090_expected_documents.down.sql.
CREATE TABLE doc_deadline_rule (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  doc_type     text NOT NULL,
  anchor_kind  text NOT NULL CHECK (anchor_kind IN ('si_cutoff', 'cfs_cutoff', 'vgm_cutoff', 'cy_cutoff', 'doc_cutoff', 'etd', 'eta_pod', 'eta_final', 'last_free_day') OR anchor_kind ~ '^milestone:[a-z_]+$'),
  hours_before integer NOT NULL CHECK (hours_before BETWEEN 0 AND 2160),
  direction    text NOT NULL DEFAULT 'any' CHECK (direction IN ('any', 'import', 'export')),
  chase        boolean NOT NULL DEFAULT true,
  enabled      boolean NOT NULL DEFAULT false,
  example      boolean NOT NULL DEFAULT false,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('doc_deadline_rule');
GRANT SELECT, INSERT, UPDATE (name, doc_type, anchor_kind, hours_before, direction, chase, enabled) ON doc_deadline_rule TO marsa_app;

CREATE TABLE doc_deadline_hit (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  rule_id     uuid NOT NULL,
  shipment_id uuid NOT NULL,
  due_at      timestamptz NOT NULL,
  raised_at   timestamptz NOT NULL DEFAULT now(),
  drafted     boolean NOT NULL DEFAULT false,
  UNIQUE (rule_id, shipment_id),
  FOREIGN KEY (tenant_id, rule_id) REFERENCES doc_deadline_rule (tenant_id, id)
);
SELECT app_enable_tenant_rls('doc_deadline_hit');
GRANT SELECT, INSERT, UPDATE (drafted) ON doc_deadline_hit TO marsa_app;

ALTER TABLE customs_declaration DROP CONSTRAINT customs_declaration_kind_check;
ALTER TABLE customs_declaration ADD CONSTRAINT customs_declaration_kind_check CHECK (kind IN ('import', 'bonded_entry', 'bonded_release', 'transit', 're_export', 'export'));
