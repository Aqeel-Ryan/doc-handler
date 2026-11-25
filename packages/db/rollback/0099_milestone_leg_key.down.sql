-- Rolls back 0099: restores the old key. Fails if two milestones of one kind exist for the same shipment and container on different legs (delete one first).
CREATE UNIQUE INDEX shipment_milestone_fact_uq ON shipment_milestone (shipment_id, kind, COALESCE(container_no, ''));
DROP INDEX IF EXISTS shipment_milestone_fact_leg_uq;
