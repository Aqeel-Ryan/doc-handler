-- Reverses 0007_participants: drops the visibility policies first (visibility returns to tenant-wide),
-- then the participants table (DELETES who is on which shipment). Run as marsa_owner, then:
--   DELETE FROM schema_migration WHERE name = '0007_participants.sql';
DO $$
DECLARE t text; c text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shipment','document','deadline','finding','suppressed_candidate','document_version','review_task','extracted_field','verification_result','calibration_event'] LOOP
    FOREACH c IN ARRAY ARRAY['select','update','delete'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS shipment_visibility_%s ON %I', c, t);
    END LOOP;
  END LOOP;
END $$;
DROP FUNCTION IF EXISTS app_enable_visibility(regclass, text);
DROP FUNCTION IF EXISTS app_shipment_visible(uuid);
DROP FUNCTION IF EXISTS app_scope_all();
DROP FUNCTION IF EXISTS app_current_user();
DROP TABLE IF EXISTS shipment_participant;
