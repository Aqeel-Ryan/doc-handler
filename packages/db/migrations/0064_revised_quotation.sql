-- 0064: the revised quotation (decision 53; round 2.2 of batch 2). Additive, plus one index replaced by two. Nothing is dropped but the index.
-- After a customer's change is applied to an RFQ that has a SENT quotation, a NEW VERSION is made and sent on the same RFQ. The earlier sent version keeps standing (it is what the customer holds) until the new one is SENT;
-- then it is marked replaced: status 'superseded' with replaced_by_version / replaced_at. A draft of the new version may therefore stand beside a sent one, so the one-live-quotation index is split: one draft and one sent per RFQ.
-- rfq.revision_opened_at: the RFQ-level state "revision open" (set when an applied change finds a sent quotation; cleared when the new version is sent, or the RFQ closes). While it is set the comparison, the choice and the new version are allowed.
-- customer_answer.answers_version: the customer's mail answered an EARLIER version than the latest one sent: a person decides, it is never accepted by itself.
DROP INDEX customer_quote_live_uq;
CREATE UNIQUE INDEX customer_quote_draft_uq ON customer_quote (tenant_id, rfq_id) WHERE status = 'draft';
CREATE UNIQUE INDEX customer_quote_sent_uq ON customer_quote (tenant_id, rfq_id) WHERE status = 'sent';

ALTER TABLE customer_quote ADD COLUMN replaced_by_version int CHECK (replaced_by_version IS NULL OR replaced_by_version > version);
ALTER TABLE customer_quote ADD COLUMN replaced_at timestamptz;
ALTER TABLE customer_quote ADD CONSTRAINT customer_quote_replaced_pair CHECK ((replaced_by_version IS NULL) = (replaced_at IS NULL));
-- an older SENT version that a later SENT version took the place of (the earlier product superseded a sent quotation when the new draft was made): the mark is filled from the data
UPDATE customer_quote o SET replaced_by_version = n.version, replaced_at = n.sent_at
  FROM customer_quote n
 WHERE o.status = 'superseded' AND o.sent_at IS NOT NULL AND n.tenant_id = o.tenant_id AND n.rfq_id = o.rfq_id AND n.sent_at IS NOT NULL AND n.version > o.version
   AND n.version = (SELECT min(m.version) FROM customer_quote m WHERE m.tenant_id = o.tenant_id AND m.rfq_id = o.rfq_id AND m.sent_at IS NOT NULL AND m.version > o.version);

ALTER TABLE rfq ADD COLUMN revision_opened_at timestamptz;
ALTER TABLE customer_answer ADD COLUMN answers_version int CHECK (answers_version IS NULL OR answers_version >= 1);

COMMENT ON COLUMN customer_quote.replaced_by_version IS 'The version number of the quotation that replaced this one, set when that newer version was sent (decision 53); empty while this version stands or was never replaced. A replaced version stays on record and can still be opened.';
COMMENT ON COLUMN customer_quote.replaced_at IS 'When the newer version that replaced this one was sent (UTC). A moment in time, stored in UTC.';
COMMENT ON COLUMN rfq.revision_opened_at IS 'When a customer''s change was applied after a quotation had been sent, opening a revised quotation (UTC); empty when no revision is open. Cleared when the new version is sent or the RFQ closes. A moment in time, stored in UTC.';
COMMENT ON COLUMN customer_answer.answers_version IS 'The quotation version the customer''s mail replied to when that was an earlier (replaced) version than the latest one sent; empty when it answered the latest. A person decides: it is never accepted automatically.';
