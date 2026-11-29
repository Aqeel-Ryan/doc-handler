-- Status-age escalation rules and the time zone become fields of the Saudi profile (the four rules of the clearance procedure that were only text in the status guide).
-- A NEW VERSION of each company's latest Saudi profile; nothing is edited in place. Rollback: packages/db/rollback/0130_status_age_rules.down.sql.
INSERT INTO country_profile_version (tenant_id, country, region, version, fields, note, created_by)
SELECT l.tenant_id, l.country, l.region, l.version + 1,
       l.fields || jsonb_build_object(
         'timezone', jsonb_build_object('value', 'Asia/Riyadh', 'source', 'the country''s time zone', 'as_of', '2026-11-29'),
         'status_age_rules', jsonb_build_object('value', jsonb_build_array('Under Inspection | 24h | inspection_slot_recorded | declarants+owners | No inspection slot yet | Customs is inspecting or waiting for a slot and none is recorded after one working day. Arrange the inspection and the people for it.','Waiting for Collection Fees | eod | duty_paid | declarants+owners | Fees still unpaid at the end of the day | The duties and fees are not paid by the end of the day. Get the payment approved and paid.','Ready to Print | 24h | port_charges_paid | declarants+owners | Port charges unpaid after one working day | The release can be printed and the port charges are not paid. Pay them so the cargo can leave.','Fully Released | 24h | gate_out | job+owners | No gate-out within one working day of the release | The goods are released and have not left the port. Arrange the gate-out and the delivery.'), 'source', 'a real full-container import clearance procedure supplied to MARSA (Nov 2026); to be confirmed with the authority', 'as_of', '2026-11-29')),
       'status-age rules and time zone (migration 0130)', 'system:migration'
  FROM country_profile_version l
 WHERE l.country = 'SA' AND l.region = ''
   AND l.version = (SELECT max(v.version) FROM country_profile_version v WHERE v.tenant_id = l.tenant_id AND v.country = l.country AND v.region = l.region)
   AND NOT (l.fields ? 'status_age_rules');
