-- 0032 (was 0026 on agent-prototype; renumbered after outlook-connector's 0026 to 0031 at the merge, D-47): agent prototype, surfaces first (docs/AGENT-PROTOTYPE.md; D-34 to D-41). Behind a company setting, OFF by default.
-- agent_case: one per shipment that the case agent looks after (owner = the shipment's creator, D-38).
-- agent_decision: a decision card waiting for a person: what happened, two or three options, the recommended one,
-- the evidence and an expiry. A send option is bound to the draft's content hash (D-35). Cards are never deleted;
-- they end as chosen, expired or withdrawn. Every change is audited by the code that makes it.
ALTER TABLE company_setting ADD COLUMN agent_prototype boolean NOT NULL DEFAULT false;

CREATE TABLE agent_case (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL,
  shipment_id    uuid NOT NULL,
  owner_user_id  uuid,                        -- NULL only when the shipment has no creator on record
  status         text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'paused', 'closed')),
  pause_reason   text,
  last_step_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'paused') = (pause_reason IS NOT NULL)),
  UNIQUE (tenant_id, shipment_id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, owner_user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('agent_case');
SELECT app_enable_visibility('agent_case', 'app_shipment_visible(shipment_id)');

CREATE TABLE agent_decision (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL,
  case_id            uuid NOT NULL,
  shipment_id        uuid NOT NULL,
  subject_key        text NOT NULL,           -- what the card is about, e.g. chase:shipper or confirm:<field id>
  assignee_user_id   uuid,                    -- who is asked; the case owner unless reassigned
  question           text NOT NULL CHECK (length(question) BETWEEN 1 AND 400),
  options            jsonb NOT NULL CHECK (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) BETWEEN 2 AND 3),
  recommended        text NOT NULL,           -- an option id
  evidence           jsonb NOT NULL DEFAULT '{}',   -- finding ids, document ids, field ids
  content_hash       text,                    -- the draft's hash when an option sends (D-35)
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'chosen', 'expired', 'withdrawn')),
  chosen_option      text,
  chosen_by          uuid,
  chosen_via         text CHECK (chosen_via IN ('cockpit', 'whatsapp_sim', 'whatsapp', 'web')),
  chosen_at          timestamptz,
  expires_at         timestamptz NOT NULL,
  created_by         text NOT NULL,           -- agent:<step id>, or seed:<script> before the agent exists
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'chosen') = (chosen_option IS NOT NULL AND chosen_at IS NOT NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES agent_case (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, chosen_by) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('agent_decision');
SELECT app_enable_visibility('agent_decision', 'app_shipment_visible(shipment_id)');
-- At most one open card per case and subject.
CREATE UNIQUE INDEX agent_decision_one_open ON agent_decision (tenant_id, case_id, subject_key) WHERE status = 'open';
CREATE INDEX agent_decision_waiting ON agent_decision (tenant_id, assignee_user_id) WHERE status = 'open';

GRANT SELECT, INSERT, UPDATE ON agent_case TO marsa_app;
GRANT SELECT, INSERT, UPDATE ON agent_decision TO marsa_app;
