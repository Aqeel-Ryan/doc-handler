-- Rolls back 0094: drops the audit hash chain (the chain rows and checkpoints are lost; audit_entry is untouched).
DROP TRIGGER audit_entry_chain ON audit_entry;
DROP FUNCTION audit_chain_append();
DROP TABLE audit_chain_checkpoint;
DROP TABLE audit_chain_head;
DROP TABLE audit_chain;
DROP FUNCTION audit_chain_immutable();
DROP FUNCTION audit_row_hash(bytea, audit_entry);
DROP FUNCTION audit_lp(text);
