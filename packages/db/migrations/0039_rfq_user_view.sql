-- 0039: when did this person last look at the bunch of an RFQ (docs/records/INBOX-3B.md, decision 37 item 4 "what changed since you last looked").
-- One row per person and RFQ, a time and nothing else. It is set when the person opens the bunch or the panel; the summary of what changed is worked out
-- from the RFQ's own timeline events after that time. Never mail text, never a count of what was read.
CREATE TABLE rfq_user_view (
  tenant_id  uuid NOT NULL REFERENCES company (id),
  user_id    uuid NOT NULL,
  rfq_id     uuid NOT NULL,
  viewed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, rfq_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id)
);
SELECT app_enable_tenant_rls('rfq_user_view');
GRANT SELECT, INSERT, UPDATE ON rfq_user_view TO spot_app;
