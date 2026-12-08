-- 0071: the WhatsApp STAFF LINE (round 4.4 of batch 4; decision 67; docs/records/WHATSAPP-RECONCILE.md 4.4; ALERTS-QUIET.md; WHATSAPP-TEMPLATES.md section 3). Additive: new tables only. No applied
-- migration is edited and no row is changed. The staff line's connection is a whatsapp_connection row with purpose 'staff' (0070).
--  * whatsapp_identity: the ONE number a coordinator or a Manager linked to their own MARSA account. The number is sealed (WA key ring) and found by a keyed hash (WA_PHONE_KEY), as wa_party's.
--    Deleted when the person unlinks, when the account is deactivated, or after 90 days with no message from the number.
--  * whatsapp_link_code: the one-time code a person makes on their account page and sends from their phone. Only its HASH is kept; 10 minutes, one use.
--  * whatsapp_link_try: a wrong or expired code from a number (its keyed hash and the time only), to count failed tries (5 an hour). Deleted after a day.
--  * whatsapp_alert_pref: which alert kinds a person switched on for their linked number (off by default, kind by kind).
--  * wa_staff_event: what the staff line's webhook received, kept only to answer it once (deduplicated by Meta's id). The text is SEALED and wiped when it is answered; the row goes after 14 days.
--  * wa_staff_out: what MARSA put on the staff line (an alert copy, the "more updates" message, an answer): no text, only the kind, the template's name, the status and Meta's id. The hourly and
--    daily limits are counted here; an alert copy held outside working hours waits here as 'queued'.
--  * wa_staff_press: a confirm button shown on the staff line (an Aqeel card, a draft to prepare, an approval): one use, 30 minutes. A reason typed for a decline, or the fields read for a new RFQ,
--    are kept SEALED here until the press or the expiry, then wiped; so is a note the person typed for a draft (never in the plain args).

CREATE TABLE whatsapp_identity (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES company (id),
  user_id          uuid NOT NULL,
  connection_id    uuid NOT NULL,
  number_sealed    text NOT NULL CHECK (length(number_sealed) <= 400),
  number_hmac      text NOT NULL CHECK (length(number_hmac) = 64),
  linked_at        timestamptz NOT NULL,
  last_inbound_at  timestamptz,
  stopped_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, user_id),
  UNIQUE (tenant_id, connection_id, number_hmac),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, connection_id) REFERENCES whatsapp_connection (tenant_id, id)
);
SELECT app_enable_tenant_rls('whatsapp_identity');
GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_identity TO spot_app;

CREATE TABLE whatsapp_link_code (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES company (id),
  user_id     uuid NOT NULL,
  code_hash   text NOT NULL CHECK (length(code_hash) = 64),
  created_at  timestamptz NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code_hash),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('whatsapp_link_code');
GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_link_code TO spot_app;

CREATE TABLE whatsapp_link_try (
  id             bigserial PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES company (id),
  connection_id  uuid NOT NULL,
  number_hmac    text NOT NULL CHECK (length(number_hmac) = 64),
  at             timestamptz NOT NULL,
  FOREIGN KEY (tenant_id, connection_id) REFERENCES whatsapp_connection (tenant_id, id)
);
SELECT app_enable_tenant_rls('whatsapp_link_try');
CREATE INDEX whatsapp_link_try_idx ON whatsapp_link_try (tenant_id, number_hmac, at);
GRANT SELECT, INSERT, DELETE ON whatsapp_link_try TO spot_app;
GRANT USAGE ON SEQUENCE whatsapp_link_try_id_seq TO spot_app;

CREATE TABLE whatsapp_alert_pref (
  tenant_id   uuid NOT NULL REFERENCES company (id),
  user_id     uuid NOT NULL,
  kind        text NOT NULL CHECK (kind ~ '^[a-z_]{3,40}$'),
  enabled     boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, kind),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('whatsapp_alert_pref');
GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_alert_pref TO spot_app;

CREATE TABLE wa_staff_event (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES company (id),
  connection_id   uuid NOT NULL,
  wamid           text NOT NULL CHECK (length(wamid) BETWEEN 1 AND 200),
  number_hmac     text CHECK (number_hmac IS NULL OR length(number_hmac) = 64),
  number_sealed   text CHECK (number_sealed IS NULL OR length(number_sealed) <= 400),
  kind            text NOT NULL CHECK (kind IN ('text', 'tap', 'other')),
  body_sealed     text CHECK (body_sealed IS NULL OR length(body_sealed) <= 40000),
  button_id       text CHECK (button_id IS NULL OR (length(button_id) BETWEEN 1 AND 200)),
  at              timestamptz NOT NULL,
  handled_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, wamid),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES whatsapp_connection (tenant_id, id)
);
SELECT app_enable_tenant_rls('wa_staff_event');
CREATE INDEX wa_staff_event_open_idx ON wa_staff_event (tenant_id, connection_id, at) WHERE handled_at IS NULL;
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_staff_event TO spot_app;

CREATE TABLE wa_staff_out (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES company (id),
  user_id        uuid NOT NULL,
  alert_id       uuid,
  kind           text NOT NULL CHECK (kind IN ('alert', 'more', 'reply')),
  template_name  text CHECK (template_name IS NULL OR template_name ~ '^[a-z0-9_]{1,64}$'),
  status         text NOT NULL CHECK (status IN ('queued', 'sent', 'failed', 'dropped')),
  wamid          text CHECK (wamid IS NULL OR (length(wamid) BETWEEN 1 AND 200)),
  reason         text CHECK (reason IS NULL OR length(reason) <= 200),
  created_at     timestamptz NOT NULL,
  sent_at        timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT wa_staff_out_sent_whole CHECK (status <> 'sent' OR sent_at IS NOT NULL),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, alert_id) REFERENCES alert (tenant_id, id) ON DELETE SET NULL (alert_id)
);
SELECT app_enable_tenant_rls('wa_staff_out');
CREATE UNIQUE INDEX wa_staff_out_alert_uq ON wa_staff_out (tenant_id, alert_id) WHERE alert_id IS NOT NULL;
CREATE INDEX wa_staff_out_user_idx ON wa_staff_out (tenant_id, user_id, sent_at) WHERE status = 'sent';
CREATE INDEX wa_staff_out_queued_idx ON wa_staff_out (tenant_id, created_at) WHERE status = 'queued';
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_staff_out TO spot_app;

CREATE TABLE wa_staff_press (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES company (id),
  user_id         uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('card', 'prepare', 'approval', 'decline')),
  card_id         uuid,
  tool            text CHECK (tool IS NULL OR tool ~ '^[a-z_]{3,40}$'),
  args            jsonb NOT NULL DEFAULT '{}',
  approval_id     uuid,
  body_sealed     text CHECK (body_sealed IS NULL OR length(body_sealed) <= 40000),
  awaiting_text   boolean NOT NULL DEFAULT false,
  state           text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'used', 'dismissed', 'expired')),
  created_at      timestamptz NOT NULL,
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT wa_staff_press_card CHECK (kind <> 'card' OR card_id IS NOT NULL),
  CONSTRAINT wa_staff_press_prepare CHECK (kind <> 'prepare' OR tool IS NOT NULL),
  CONSTRAINT wa_staff_press_approval CHECK (kind NOT IN ('approval', 'decline') OR approval_id IS NOT NULL),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, card_id) REFERENCES aqeel_card (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, approval_id) REFERENCES approval_request (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('wa_staff_press');
CREATE INDEX wa_staff_press_user_idx ON wa_staff_press (tenant_id, user_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_staff_press TO spot_app;

-- the data dictionary (decision 47): a comment on every new table and column
COMMENT ON TABLE whatsapp_identity IS 'The WhatsApp number a coordinator or a Manager linked to their own MARSA account, on the staff line (sealed; found by a keyed hash).';
COMMENT ON TABLE whatsapp_link_code IS 'A one-time code a person made on their account page to link their WhatsApp number (only its hash; 10 minutes, one use).';
COMMENT ON TABLE whatsapp_link_try IS 'A wrong or expired link code sent to the staff line: the number''s keyed hash and the time only, to count failed tries (5 an hour).';
COMMENT ON TABLE whatsapp_alert_pref IS 'Which alert kinds a person switched on for their linked WhatsApp number (off by default).';
COMMENT ON TABLE wa_staff_event IS 'A message or a button tap the staff line received, kept only to answer it once; its text is sealed and wiped once answered.';
COMMENT ON TABLE wa_staff_out IS 'What MARSA put on the staff line (an alert copy, the more-updates message, an answer): the kind, the template, the status, never the text.';
COMMENT ON TABLE wa_staff_press IS 'A confirm button shown on the staff line (an Aqeel card, a draft to prepare, an approval): one use within 30 minutes.';
COMMENT ON COLUMN whatsapp_identity.id IS 'The identifier of the link.';
COMMENT ON COLUMN whatsapp_identity.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN whatsapp_identity.user_id IS 'The person whose number it is.';
COMMENT ON COLUMN whatsapp_identity.connection_id IS 'The staff line the number is linked on.';
COMMENT ON COLUMN whatsapp_identity.number_sealed IS 'The person''s WhatsApp number, sealed with the WA key ring. [personal data]';
COMMENT ON COLUMN whatsapp_identity.number_hmac IS 'A keyed hash of the number, to find it again without opening it. [personal data]';
COMMENT ON COLUMN whatsapp_identity.linked_at IS 'When the number was linked (UTC).';
COMMENT ON COLUMN whatsapp_identity.last_inbound_at IS 'When the person last wrote from the number: the 24-hour window runs from here (UTC).';
COMMENT ON COLUMN whatsapp_identity.stopped_at IS 'When the person sent STOP: no alert copy goes to the number until START (UTC).';
COMMENT ON COLUMN whatsapp_identity.created_at IS 'When the row was made (UTC).';
COMMENT ON COLUMN whatsapp_link_code.id IS 'The identifier of the code.';
COMMENT ON COLUMN whatsapp_link_code.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN whatsapp_link_code.user_id IS 'The person who made the code.';
COMMENT ON COLUMN whatsapp_link_code.code_hash IS 'The hash of the code (the code itself is shown once and never kept). [security]';
COMMENT ON COLUMN whatsapp_link_code.created_at IS 'When the code was made (UTC).';
COMMENT ON COLUMN whatsapp_link_code.expires_at IS 'When the code stops working (UTC).';
COMMENT ON COLUMN whatsapp_link_code.used_at IS 'When the code linked a number (UTC).';
COMMENT ON COLUMN whatsapp_link_try.id IS 'The identifier of the try.';
COMMENT ON COLUMN whatsapp_link_try.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN whatsapp_link_try.connection_id IS 'The staff line the code was sent to.';
COMMENT ON COLUMN whatsapp_link_try.number_hmac IS 'A keyed hash of the number that sent the wrong code. [personal data]';
COMMENT ON COLUMN whatsapp_link_try.at IS 'When the wrong code came (UTC).';
COMMENT ON COLUMN whatsapp_alert_pref.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN whatsapp_alert_pref.user_id IS 'The person.';
COMMENT ON COLUMN whatsapp_alert_pref.kind IS 'The alert kind (docs/records/ALERTS-QUIET.md).';
COMMENT ON COLUMN whatsapp_alert_pref.enabled IS 'Whether a copy of this kind of alert goes to the person''s linked number.';
COMMENT ON COLUMN whatsapp_alert_pref.updated_at IS 'When the person last changed it (UTC).';
COMMENT ON COLUMN wa_staff_event.id IS 'The identifier of the event.';
COMMENT ON COLUMN wa_staff_event.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN wa_staff_event.connection_id IS 'The staff line that received it.';
COMMENT ON COLUMN wa_staff_event.wamid IS 'Meta''s identifier of the message (a second delivery of the same id changes nothing).';
COMMENT ON COLUMN wa_staff_event.number_hmac IS 'A keyed hash of the number that wrote. [personal data]';
COMMENT ON COLUMN wa_staff_event.number_sealed IS 'The number that wrote, sealed with the WA key ring and wiped once answered (a code that links it keeps it in whatsapp_identity). [personal data]';
COMMENT ON COLUMN wa_staff_event.kind IS 'text (a typed message), tap (a button) or other (anything else, never answered).';
COMMENT ON COLUMN wa_staff_event.body_sealed IS 'The typed text, sealed with the WA key ring and wiped once answered. [mail text]';
COMMENT ON COLUMN wa_staff_event.button_id IS 'The id of the button tapped (made by MARSA).';
COMMENT ON COLUMN wa_staff_event.at IS 'When the message was written, by Meta''s clock (UTC).';
COMMENT ON COLUMN wa_staff_event.handled_at IS 'When it was answered (UTC).';
COMMENT ON COLUMN wa_staff_event.created_at IS 'When MARSA stored it (UTC).';
COMMENT ON COLUMN wa_staff_out.id IS 'The identifier of the outgoing message.';
COMMENT ON COLUMN wa_staff_out.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN wa_staff_out.user_id IS 'The person it went to (their linked number).';
COMMENT ON COLUMN wa_staff_out.alert_id IS 'The alert it copies, for an alert copy.';
COMMENT ON COLUMN wa_staff_out.kind IS 'alert (a copy of an alert), more (the more-updates message) or reply (an answer to the person).';
COMMENT ON COLUMN wa_staff_out.template_name IS 'The approved template used, outside the 24-hour window.';
COMMENT ON COLUMN wa_staff_out.status IS 'queued (waiting for working hours or the limit), sent, failed or dropped (nobody waits any more).';
COMMENT ON COLUMN wa_staff_out.wamid IS 'Meta''s identifier of the message sent.';
COMMENT ON COLUMN wa_staff_out.reason IS 'A short reason when it failed or was dropped (never text of the alert).';
COMMENT ON COLUMN wa_staff_out.created_at IS 'When it was queued (UTC).';
COMMENT ON COLUMN wa_staff_out.sent_at IS 'When Meta took it (UTC).';
COMMENT ON COLUMN wa_staff_press.id IS 'The identifier of the button.';
COMMENT ON COLUMN wa_staff_press.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN wa_staff_press.user_id IS 'The person the button was shown to (only their linked number can press it).';
COMMENT ON COLUMN wa_staff_press.kind IS 'card (an Aqeel card), prepare (a draft to prepare), approval (approve or decline) or decline (decline with a typed reason).';
COMMENT ON COLUMN wa_staff_press.card_id IS 'The Aqeel card the button confirms.';
COMMENT ON COLUMN wa_staff_press.tool IS 'The prepare tool the button runs (from the fixed list).';
COMMENT ON COLUMN wa_staff_press.args IS 'The values the prepare tool runs with (JSON: ids, names and fixed words only; never the person''s own words, which are sealed in body_sealed).';
COMMENT ON COLUMN wa_staff_press.approval_id IS 'The approval request the button decides.';
COMMENT ON COLUMN wa_staff_press.body_sealed IS 'A decline reason the Manager typed, the fields read for a new RFQ, or a note the person typed for a draft, sealed and wiped at the press or the expiry. [mail text]';
COMMENT ON COLUMN wa_staff_press.awaiting_text IS 'Waiting for the Manager to type the decline reason.';
COMMENT ON COLUMN wa_staff_press.state IS 'pending, used, dismissed or expired.';
COMMENT ON COLUMN wa_staff_press.created_at IS 'When the button was shown (UTC).';
COMMENT ON COLUMN wa_staff_press.expires_at IS 'When the button stops working (UTC).';
COMMENT ON COLUMN wa_staff_press.used_at IS 'When it was pressed (UTC).';
