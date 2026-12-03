-- 0008: the ledger remembers the provider's id for the mail, so "Not read as RFQs" can fetch the original again (never stored) and make an RFQ from it.
ALTER TABLE inbound_ledger ADD COLUMN provider_ref text;
CREATE INDEX inbound_ledger_noise_idx ON inbound_ledger (tenant_id, created_at DESC) WHERE outcome = 'noise';
