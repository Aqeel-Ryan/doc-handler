-- Drops the trigger that puts the sender's signature on a new draft, and its function. Nothing a person made is lost: the signatures already written stay in the drafts' text (and spec.signed stays in their spec).
DROP TRIGGER IF EXISTS job_message_sign_draft ON job_message;
DROP FUNCTION IF EXISTS job_message_sign_draft();
