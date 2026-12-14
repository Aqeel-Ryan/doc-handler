-- 0085: the words a coordinator puts on their own quotation PDF (owner, 14 Dec 2026, decision 82): what goes beside the price, the conditions and surcharges, what is not included, a note and a closing line.
-- One row per person; only that person reads or changes it through the screens. The words are theirs and are printed as written. Nothing is filled in for them: a figure on a quotation is never ours to invent.
CREATE TABLE user_quote_template (
  tenant_id  uuid NOT NULL REFERENCES company (id),
  user_id    uuid NOT NULL,
  price_note text NOT NULL DEFAULT '' CHECK (length(price_note) <= 200),
  conditions text NOT NULL DEFAULT '' CHECK (length(conditions) <= 3000),
  excluded   text NOT NULL DEFAULT '' CHECK (length(excluded) <= 2000),
  note       text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  closing    text NOT NULL DEFAULT '' CHECK (length(closing) <= 500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('user_quote_template');
GRANT SELECT, INSERT, UPDATE ON user_quote_template TO spot_app;

COMMENT ON TABLE user_quote_template IS 'The words a coordinator prints on their own quotation PDF.';
COMMENT ON COLUMN user_quote_template.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN user_quote_template.user_id IS 'The coordinator whose words these are.';
COMMENT ON COLUMN user_quote_template.price_note IS 'Printed beside the price, for example what it includes.';
COMMENT ON COLUMN user_quote_template.conditions IS 'Surcharges and conditions, one paragraph per line.';
COMMENT ON COLUMN user_quote_template.excluded IS 'What the price does not include, in the coordinator''s words.';
COMMENT ON COLUMN user_quote_template.note IS 'A note under the conditions, for example that the rate changes with weight or volume.';
COMMENT ON COLUMN user_quote_template.closing IS 'The last line of the quotation.';
COMMENT ON COLUMN user_quote_template.updated_at IS 'When the words were last saved (UTC).';
