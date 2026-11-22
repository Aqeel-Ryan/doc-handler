-- 0096_languages: ADDITIVE, nothing dropped and no data changed. Languages of what MARSA writes (D-64).
-- * app_user.language ('en' or 'ar', default 'en'): the person's own language. Internal alerts, digests and notice emails to that person follow it (set when they switch language in the app).
-- * client.language ('en', 'ar' or 'both', default 'en'): the language of drafts written to this customer (chases, status updates, quote follow-ups, payment reminders and the rest).
-- * job_message.language ('en', 'ar' or 'both', null = not decided by a person): the language a draft was written in, and what a person chose for that one draft before approving it.
-- Rollback: packages/db/rollback/0096_languages.down.sql.
ALTER TABLE app_user ADD COLUMN language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar'));
ALTER TABLE client ADD COLUMN language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'both'));
ALTER TABLE job_message ADD COLUMN language text CHECK (language IS NULL OR language IN ('en', 'ar', 'both'));
