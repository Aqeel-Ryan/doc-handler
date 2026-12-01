-- Round 2a of docs/plans/DIVERSION-ROAD.md: job.destination_port did three jobs (what the customer sees, the sea port the cargo is discharged at, and where customs is cleared). It is now three fields:
--   destination_port     the FINAL DESTINATION, what the customer sees (unchanged: the column keeps its name and its meaning "where it goes")
--   discharge_port       the SEA DISCHARGE PORT: the end of the last sea leg once legs are saved; drives the arrival, the free-time clocks and the truck's pickup
--   customs_entry_point  the CUSTOMS ENTRY POINT, a port or a border post: drives the customs country
-- Existing jobs get all three from the value they have today. A reader whose new field is empty falls back to destination_port, so a job made with SQL (a test) or by a code path that does not know the new fields behaves as before.
-- Additive. Rollback: packages/db/rollback/0139_job_three_ports.down.sql (refuses while a job's three ports are not all the same, because the difference is what would be lost).
ALTER TABLE job
  ADD COLUMN discharge_port text CHECK (discharge_port IS NULL OR length(discharge_port) <= 120),
  ADD COLUMN customs_entry_point text CHECK (customs_entry_point IS NULL OR length(customs_entry_point) <= 120);

-- Row-level security is forced on job even for the owner, so an UPDATE here would see no rows at all: it is lifted for this one statement, inside this transaction, and put back.
ALTER TABLE job NO FORCE ROW LEVEL SECURITY;
UPDATE job SET discharge_port = destination_port, customs_entry_point = destination_port WHERE destination_port IS NOT NULL;
ALTER TABLE job FORCE ROW LEVEL SECURITY;
