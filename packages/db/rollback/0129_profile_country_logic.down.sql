-- Refuses to roll back when a person has built on the version this migration made, or a declaration was prepared under it: nothing a person made is ever deleted.
ALTER TABLE country_profile_version NO FORCE ROW LEVEL SECURITY; -- so the check sees every company's rows, not none
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM country_profile_version s JOIN country_profile_version later
               ON later.tenant_id = s.tenant_id AND later.country = s.country AND later.region = s.region AND later.version > s.version AND later.created_by <> 'system:migration'
              WHERE s.created_by = 'system:migration' AND s.note = 'fields moved out of the engine into the profile (migration 0129)') THEN
    RAISE EXCEPTION 'Cannot roll back 0129: a person has edited a country profile after this migration changed it. Nothing is deleted. Undo those edits by hand first (a profile edit is a new version; you cannot remove it from here).';
  END IF;
  IF EXISTS (SELECT 1 FROM customs_declaration d JOIN country_profile_version s ON s.id = d.profile_version_id
              WHERE s.created_by = 'system:migration' AND s.note = 'fields moved out of the engine into the profile (migration 0129)') THEN
    RAISE EXCEPTION 'Cannot roll back 0129: a customs declaration was prepared under the profile version this migration made. Nothing is deleted.';
  END IF;
END $$;
DELETE FROM country_profile_version WHERE created_by = 'system:migration' AND note = 'fields moved out of the engine into the profile (migration 0129)';
ALTER TABLE country_profile_version FORCE ROW LEVEL SECURITY;
