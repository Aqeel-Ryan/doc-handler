-- Country logic out of the general engine: the customs bloc, the conformity scheme (Saudi SABER), the manifest task windows and the missing-documents escalation are fields of the country profile.
-- Companies that already have a Qatar, UAE or Saudi profile get a NEW VERSION of it with the fields added (nothing is edited in place; a declaration prepared earlier keeps the version it was prepared under).
-- Rollback: packages/db/rollback/0129_profile_country_logic.down.sql removes the added fields from the versions this migration made.
INSERT INTO country_profile_version (tenant_id, country, region, version, fields, note, created_by)
SELECT l.tenant_id, l.country, l.region, l.version + 1,
       l.fields
         || jsonb_build_object('bloc_name', jsonb_build_object('value', 'GCC', 'source', 'the MARSA customs brief', 'as_of', '2026-11-28'),
                               'bloc_countries', jsonb_build_object('value', jsonb_build_array('QA', 'AE', 'SA', 'KW', 'BH', 'OM'), 'source', 'the MARSA customs brief', 'as_of', '2026-11-28'))
         || CASE WHEN l.country = 'SA' THEN jsonb_build_object(
              'conformity_scheme', jsonb_build_object('value', 'SABER', 'source', 'a real full-container import clearance procedure supplied to MARSA (Nov 2026); to be confirmed with the authority', 'as_of', '2026-11-28'),
              'conformity_required_from', COALESCE(l.fields -> 'saber_shipment_certificate_required_from', jsonb_build_object('value', '2025-10-01', 'source', 'a real full-container import clearance procedure supplied to MARSA (Nov 2026); to be confirmed with the authority', 'as_of', '2026-11-28')),
              'conformity_shipment_doc', jsonb_build_object('value', 'saber_shipment_certificate', 'source', 'MARSA document types', 'as_of', '2026-11-28'),
              'conformity_product_doc', jsonb_build_object('value', 'saber_product_certificate', 'source', 'MARSA document types', 'as_of', '2026-11-28'),
              'conformity_authority_pattern', jsonb_build_object('value', 'saber|pcoc|saso', 'source', 'a real full-container import clearance procedure supplied to MARSA (Nov 2026); to be confirmed with the authority', 'as_of', '2026-11-28'),
              'manifest_task_starts_hours_before_arrival', jsonb_build_object('value', 72, 'source', 'a real full-container import clearance procedure supplied to MARSA (Nov 2026); to be confirmed with the authority', 'as_of', '2026-11-28'),
              'manifest_escalation_hours_before_arrival', jsonb_build_object('value', 24, 'source', 'a real full-container import clearance procedure supplied to MARSA (Nov 2026); to be confirmed with the authority', 'as_of', '2026-11-28'),
              'document_escalation_days_before_eta', jsonb_build_object('value', 2, 'source', 'a real full-container import clearance procedure supplied to MARSA (Nov 2026); to be confirmed with the authority', 'as_of', '2026-11-28'))
            ELSE '{}'::jsonb END,
       'fields moved out of the engine into the profile (migration 0129)', 'system:migration'
  FROM country_profile_version l
 WHERE l.country IN ('QA', 'AE', 'SA')
   AND l.version = (SELECT max(v.version) FROM country_profile_version v WHERE v.tenant_id = l.tenant_id AND v.country = l.country AND v.region = l.region)
   AND NOT (l.fields ? 'bloc_countries');
