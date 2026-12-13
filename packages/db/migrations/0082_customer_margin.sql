-- 0082: the margin a coordinator last quoted to a customer on a lane (the MARGIN change, owner 13 Dec 2026, decision 77).
-- One row per company, customer, coordinator, mode and first lane (origin and destination place codes; empty when the RFQ has no confirmed place code). Written when a quotation is SENT (set_how 'quoted') or edited by the
-- coordinator in the customer section (set_how 'edited'). It is read only to RECOMMEND a margin after the partners replied; a person still confirms it. Only its own coordinator reads or changes a row.
CREATE TABLE customer_margin (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  customer_id   uuid NOT NULL,
  user_id       uuid NOT NULL,
  mode          text NOT NULL CHECK (mode IN ('FCL', 'LCL', 'AIR', 'FTL', 'LTL')),
  -- a place code as the RFQ's lane holds it (five characters: country and place); no foreign key, so a place list that changes never blocks or rewrites a remembered margin
  origin_locode text CHECK (origin_locode IS NULL OR origin_locode ~ '^[A-Z]{2}[A-Z0-9]{3}$'),
  dest_locode   text CHECK (dest_locode IS NULL OR dest_locode ~ '^[A-Z]{2}[A-Z0-9]{3}$'),
  margin_pct    numeric(5, 2) NOT NULL CHECK (margin_pct >= 0 AND margin_pct < 100),
  set_how       text NOT NULL CHECK (set_how IN ('quoted', 'edited')),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customer (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('customer_margin');
CREATE UNIQUE INDEX customer_margin_lane_uq ON customer_margin (tenant_id, customer_id, user_id, mode, (coalesce(origin_locode, '')), (coalesce(dest_locode, '')));
CREATE INDEX customer_margin_user_idx ON customer_margin (tenant_id, user_id, customer_id, updated_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON customer_margin TO spot_app;

COMMENT ON TABLE customer_margin IS 'The margin on cost a coordinator last quoted (or edited) for a customer on a lane; only suggested next time, never applied silently.';
COMMENT ON COLUMN customer_margin.id IS 'Unique ID of the row.';
COMMENT ON COLUMN customer_margin.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN customer_margin.customer_id IS 'The customer the margin was quoted to.';
COMMENT ON COLUMN customer_margin.user_id IS 'The coordinator whose memory this is; nobody else reads it.';
COMMENT ON COLUMN customer_margin.mode IS 'The mode of the lane (FCL, LCL, AIR, FTL or LTL).';
COMMENT ON COLUMN customer_margin.origin_locode IS 'The place code of the lane''s origin; empty when the RFQ had none.';
COMMENT ON COLUMN customer_margin.dest_locode IS 'The place code of the lane''s destination; empty when the RFQ had none.';
COMMENT ON COLUMN customer_margin.margin_pct IS 'The margin on cost, in percent of the cost.';
COMMENT ON COLUMN customer_margin.set_how IS 'How it was set: quoted (a quotation was sent at it) or edited (the coordinator typed it in the customer section).';
COMMENT ON COLUMN customer_margin.updated_at IS 'When it was last set (UTC).';
