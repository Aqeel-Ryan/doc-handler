-- 0040: mood labels (decision 37, item 3): urgent, reminder, unhappy, each with the ONE sentence from the customer's own mail that caused it. RFQ mail only.
-- The mail itself is never stored: only the short sentence that supports the label (at most 300 characters). A mail read as calm leaves a 'calm' row with no sentence,
-- so a label from an older mail is not shown once a newer mail was calm. One row per kind per source mail. Nothing here is ever about price (checked in code before the insert).
-- The app role may read and add; it may not change or delete (a row goes with its RFQ: the cascade).
CREATE TABLE rfq_signal (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq            bigint GENERATED ALWAYS AS IDENTITY,                 -- the order labels were read in (newer = larger), immune to equal clocks
  tenant_id      uuid NOT NULL REFERENCES company (id),
  rfq_id         uuid NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('urgent', 'reminder', 'unhappy', 'calm')),
  sentence       text NOT NULL DEFAULT '',
  mail_ref       text NOT NULL CHECK (mail_ref ~ '^[A-Za-z0-9_:.-]{1,128}$'),   -- the rfq_mail_ref id or a provider-id hash: no address, no subject, no spaces
  reminder_count smallint CHECK (reminder_count BETWEEN 1 AND 20),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rfq_signal_sentence_cap CHECK (char_length(sentence) <= 300),
  CONSTRAINT rfq_signal_sentence_shown CHECK ((kind = 'calm') = (sentence = '')),   -- a label always carries its sentence; calm carries none
  CONSTRAINT rfq_signal_count_kind CHECK (reminder_count IS NULL OR kind = 'reminder'),
  UNIQUE (tenant_id, rfq_id, mail_ref, kind),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('rfq_signal');
CREATE INDEX rfq_signal_rfq_idx ON rfq_signal (tenant_id, rfq_id, seq DESC);
GRANT SELECT, INSERT ON rfq_signal TO spot_app;
