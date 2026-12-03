-- 0012: Round 5, after sending. The outcome of an RFQ (won, lost, expired, cancelled) with a reason code list, what a customer's answer was read as, the changes a customer asks for
-- (kept as a PROPOSAL beside the current values: never applied by themselves), and the alert kinds this round writes. Customer mail text is never stored: an answer keeps
-- what it was read as, not the words.

CREATE TABLE rfq_outcome (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES company (id),
  rfq_id         uuid NOT NULL,
  outcome        text NOT NULL CHECK (outcome IN ('won', 'lost', 'expired', 'cancelled')),
  reason_code    text CHECK (reason_code IN ('price', 'timing', 'competitor', 'no_response', 'customer_cancelled', 'cannot_serve', 'duplicate', 'other')),   -- lost (and cancelled) say why
  reason_note    text CHECK (reason_note IS NULL OR length(reason_note) <= 500),
  quote_id       uuid,                                        -- the quotation that won, when there is one
  how            text NOT NULL CHECK (how IN ('mail', 'hand', 'system')),   -- 'mail' = the customer's plain yes was read; 'system' = it expired
  recorded_by    text NOT NULL,
  recorded_at    timestamptz NOT NULL DEFAULT now(),
  reopened_at    timestamptz,                                 -- a person reopened it: the row stays as history, the RFQ is open again
  reopened_by    text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES customer_quote (tenant_id, id),
  CONSTRAINT lost_has_reason CHECK (outcome <> 'lost' OR reason_code IS NOT NULL)
);
SELECT app_enable_tenant_rls('rfq_outcome');
CREATE INDEX rfq_outcome_rfq_idx ON rfq_outcome (tenant_id, rfq_id, recorded_at DESC);

ALTER TABLE rfq
  ADD COLUMN won_at timestamptz,
  ADD COLUMN lost_at timestamptz,
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN paused_by text,
  ADD COLUMN paused_at timestamptz,
  ADD COLUMN pause_reason text;

-- What a customer's mail on an RFQ was read as. No text: only the reading, who/when, and the ledger row it came from.
CREATE TABLE customer_answer (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  rfq_id        uuid NOT NULL,
  ledger_id     uuid,
  quote_id      uuid,
  intent        text NOT NULL CHECK (intent IN ('accept', 'reject', 'question', 'conditional', 'counter', 'change', 'cancel', 'other')),
  plain_yes     boolean NOT NULL DEFAULT false,               -- an unconditional yes and nothing else
  read_by       text NOT NULL CHECK (read_by IN ('rules', 'model', 'rules+model')),
  handled_by    text,                                         -- who looked, when a person had to
  handled_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, ledger_id) REFERENCES inbound_ledger (tenant_id, id),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES customer_quote (tenant_id, id)
);
SELECT app_enable_tenant_rls('customer_answer');
CREATE INDEX customer_answer_rfq_idx ON customer_answer (tenant_id, rfq_id, created_at DESC);

-- A change the customer asks for: shown beside the current values, applied only by a person. `changes` = {field: {from, to}} with the fields the RFQ already has
-- (lane places, equipment, goods, weight, volume, incoterm, ready date, needed-by, transshipment preference); `kind` 'cancel' carries no changes.
CREATE TABLE amendment_proposal (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  rfq_id        uuid NOT NULL,
  answer_id     uuid,
  kind          text NOT NULL CHECK (kind IN ('change', 'cancel')),
  changes       jsonb NOT NULL DEFAULT '{}',
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'dismissed', 'superseded')),
  decided_by    text,
  decided_at    timestamptz,
  note          text CHECK (note IS NULL OR length(note) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, answer_id) REFERENCES customer_answer (tenant_id, id)
);
SELECT app_enable_tenant_rls('amendment_proposal');
CREATE INDEX amendment_proposal_open_idx ON amendment_proposal (tenant_id, rfq_id) WHERE status = 'open';

-- A quotation can be reminded about once or twice before it expires (drafts only, in working hours); `reminders_sent` is counted per quotation.
ALTER TABLE customer_quote
  ADD COLUMN reminders_sent smallint NOT NULL DEFAULT 0,
  ADD COLUMN last_reminder_at timestamptz,
  ADD COLUMN expiry_alerted_at timestamptz;

GRANT SELECT, INSERT, UPDATE ON rfq_outcome, customer_answer, amendment_proposal TO spot_app;
