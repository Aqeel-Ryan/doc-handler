-- 0104_allocation_handover: ADDITIVE.
-- * job.allocated_to_user_id / allocated_by / allocated_at: the Sales manager a new enquiry is allocated to (overseeing it). Separate from assignee_user_id (who works the job now).
-- * job.handed_to_user_id / handed_to_dept / handed_by / handed_at: a hand-over to ONE person in the next department (null = the department's queue, as before).
--   If that person is deactivated later, the job falls back to the queue and says so on its history.
-- Rollback: packages/db/rollback/0104_allocation_handover.down.sql.
ALTER TABLE job
  ADD COLUMN allocated_to_user_id uuid,
  ADD COLUMN allocated_by text,
  ADD COLUMN allocated_at timestamptz,
  ADD COLUMN handed_to_user_id uuid,
  ADD COLUMN handed_to_dept text CHECK (handed_to_dept IS NULL OR handed_to_dept IN ('sales', 'documentation', 'operations', 'customs', 'transport', 'accounts')),
  ADD COLUMN handed_by text,
  ADD COLUMN handed_at timestamptz;
CREATE INDEX job_allocated_idx ON job (tenant_id, allocated_to_user_id) WHERE allocated_to_user_id IS NOT NULL;
CREATE INDEX job_handed_idx ON job (tenant_id, handed_to_user_id) WHERE handed_to_user_id IS NOT NULL;
GRANT UPDATE (allocated_to_user_id, allocated_by, allocated_at, handed_to_user_id, handed_to_dept, handed_by, handed_at) ON job TO marsa_app;
