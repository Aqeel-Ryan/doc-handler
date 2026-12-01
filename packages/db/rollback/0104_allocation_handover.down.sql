-- Rolls back 0104: the allocation and hand-over choices are lost; jobs keep their department and assignee.
DROP INDEX job_allocated_idx; DROP INDEX job_handed_idx;
ALTER TABLE job DROP COLUMN allocated_to_user_id, DROP COLUMN allocated_by, DROP COLUMN allocated_at, DROP COLUMN handed_to_user_id, DROP COLUMN handed_to_dept, DROP COLUMN handed_by, DROP COLUMN handed_at;
