-- Rollback of 0029: deletes declaration worksheets and the job charges ledger.
DROP TABLE job_charge;
DROP TABLE customs_declaration;
