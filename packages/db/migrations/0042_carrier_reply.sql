-- 0042: the carrier's answer to a late-change request is read (accepted / refused / unclear, the fee, whether the vessel can still be made) and kept
-- on the request as a SUGGESTION with a capped excerpt of their words. Nothing is recorded from it until a person confirms it on the request.
-- Rollback: packages/db/rollback/0042_carrier_reply.down.sql.
ALTER TABLE late_request ADD COLUMN carrier_reply jsonb;
