-- Diversion and road delivery, round 1 (docs/plans/DIVERSION-ROAD.md). Additive; each piece is guarded in the rollback (packages/db/rollback/0138_diversion_road.down.sql).
--
-- 1. Free-time clocks start when the cargo arrives at the port of discharge, with the days not entered yet: free_days may be empty and the source may be 'milestone' ("started by the arrival, the days still
--    to be entered by a person or read from a document"). MARSA still assumes no number of days. start_place is where it started.
ALTER TABLE job_free_time DROP CONSTRAINT job_free_time_free_days_check;
ALTER TABLE job_free_time ALTER COLUMN free_days DROP NOT NULL;
ALTER TABLE job_free_time ADD CONSTRAINT job_free_time_free_days_check CHECK (free_days IS NULL OR (free_days >= 1 AND free_days <= 365));
ALTER TABLE job_free_time DROP CONSTRAINT job_free_time_source_check;
ALTER TABLE job_free_time ADD CONSTRAINT job_free_time_source_check CHECK (source IN ('document', 'entered', 'milestone'));
ALTER TABLE job_free_time ADD COLUMN start_place text CHECK (start_place IS NULL OR length(start_place) <= 120);

-- 2. A border crossing is a record of the transit (number, office, guarantee, dates, document) and a container can cross several borders: for border_crossed the place is part of the key.
--    Record only: MARSA files nothing. The transit record is an object kept on the milestone.
ALTER TABLE shipment_milestone ADD COLUMN transit jsonb CHECK (transit IS NULL OR (kind = 'border_crossed' AND jsonb_typeof(transit) = 'object'));
DROP INDEX shipment_milestone_fact_leg_uq;
CREATE UNIQUE INDEX shipment_milestone_fact_leg_uq ON shipment_milestone (shipment_id, kind, COALESCE(container_no, ''), COALESCE(leg_id, '00000000-0000-0000-0000-000000000000'::uuid),
  (CASE WHEN kind = 'border_crossed' THEN COALESCE(location_code, lower(btrim(location)), '') ELSE '' END));

-- 3. Where the duty is paid: set on the job by a person, no default, required before an import declaration is ready.
ALTER TABLE job ADD COLUMN duty_paid_at text CHECK (duty_paid_at IS NULL OR duty_paid_at IN ('first_gcc_entry', 'destination'));

-- 4. A diversion surcharge is a charge line "to recharge to the customer, needs approval". Never put on an invoice before a person approves it and never silently dropped: a declined one stays, with who and why.
ALTER TABLE job_charge DROP CONSTRAINT job_charge_kind_check;
ALTER TABLE job_charge ADD CONSTRAINT job_charge_kind_check CHECK (kind IN ('freight', 'duty', 'transport', 'handling', 'other', 'diversion'));
ALTER TABLE job_charge
  ADD COLUMN recharge_status text CHECK (recharge_status IS NULL OR recharge_status IN ('needs_approval', 'approved', 'declined')),
  ADD COLUMN recharge_by text, ADD COLUMN recharge_at timestamptz, ADD COLUMN recharge_note text CHECK (recharge_note IS NULL OR length(recharge_note) <= 500),
  ADD CONSTRAINT job_charge_recharge_ck CHECK (recharge_status IS NULL OR direction = 'receivable');
