-- The sender's signature is on a draft from the moment the draft is made, so the person who approves it reads the text that will go (it used to be added when they pressed Send, which cost one extra click).
-- A new email draft gets the signature of the signed-in person who made it; a draft the system makes with nobody signed in (a reminder, a clarification, a status reply) gets the job's assignee's, because that is the
-- person who will normally read and send it. A template that already decided the signature (the person's own, a locked company one, the template's own block) is left alone, and so is a draft that already ends with it.
-- What was added is recorded in spec.signed ({ user_id, text }) so that Send can tell whether the signature CHANGED since (the person edited it in Settings, or somebody else is sending) and ask again only then.
-- No table or column changes. Rollback: packages/db/rollback/0137_sign_drafts_at_creation.down.sql (drops the trigger and the function; nothing a person made is lost).
CREATE FUNCTION job_message_sign_draft() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  uid uuid;
  sig text;
BEGIN
  IF NEW.status <> 'draft' OR NEW.channel <> 'email' THEN RETURN NEW; END IF;
  IF jsonb_typeof(NEW.spec -> 'template') = 'array' AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(NEW.spec -> 'template') u WHERE u ->> 'signature' IN ('user', 'company', 'template')) THEN
    RETURN NEW;
  END IF;
  uid := app_current_user();
  IF uid IS NULL THEN SELECT assignee_user_id INTO uid FROM job WHERE id = NEW.job_id; END IF;
  IF uid IS NULL THEN RETURN NEW; END IF;
  SELECT btrim(signature) INTO sig FROM user_email_signature WHERE user_id = uid;
  IF sig IS NULL OR sig = '' OR right(rtrim(NEW.body), length(sig)) = sig THEN RETURN NEW; END IF;
  NEW.body := rtrim(NEW.body) || E'\n\n' || sig;
  NEW.spec := coalesce(NEW.spec, '{}'::jsonb) || jsonb_build_object('signed', jsonb_build_object('user_id', uid, 'text', sig));
  RETURN NEW;
END $$;
CREATE TRIGGER job_message_sign_draft BEFORE INSERT ON job_message FOR EACH ROW EXECUTE FUNCTION job_message_sign_draft();
