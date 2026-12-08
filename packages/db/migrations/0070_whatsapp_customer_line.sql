-- 0070: the WhatsApp CUSTOMER LINE (round 4.3 of batch 4; decisions 27, 33, 67, 68, 69; docs/records/WHATSAPP-RECONCILE.md 4.3 step 1). Additive: new tables, new nullable columns, two widened CHECKs.
-- No applied migration is edited and no row is changed.
--  * whatsapp_connection: one line per company and purpose (direct route only, decision 67). The line ships SWITCHED OFF (`enabled` false: N3 interim) and only the Admin turns it on.
--  * whatsapp_registry: which company a webhook's connection key belongs to, read before the company is known (like mailbox_registry). Only the HASH of the key.
--  * wa_party: one customer number on the line. The number is sealed (WA key ring) and found by an HMAC (WA_PHONE_KEY); the profile name is sealed. The recorded opt-in, the STOP and the confirmed contact link
--    live here (N2 interim: a party with any of these is kept; one with none is deleted with its last message).
--  * wa_message: one WhatsApp message. Its text is SEALED (decision 33) and deleted with the row at `expires_at` (the Admin's retention, 7 to 90 days, default 30). A photo, document or voice note is kept
--    in wa_media (the owner's ruling on N1, 8 Dec 2026): malware-scanned, its bytes SEALED in the object store, deleted with its message by the purge.
--    An OUTBOUND row is written only by a person's press (the Send route or the chat reply route), never by the webhook.
--  * wa_template: the line's approved templates, as Meta reports them (synced in round 4.5); outside the 24-hour window only an approved one may be sent.
--  * company_setting.whatsapp_retention_days (decision 33: 7 to 90, default 30, the Admin's) and whatsapp_quiet_minutes (the grouping quiet time, default 2).
--  * rfq.source gains 'whatsapp' and rfq.wa_party_id the customer number of an RFQ made from a chat; rfq_message.channel says whether a draft goes by email or WhatsApp (the ONE Send route, a field);
--    customer_answer.source and wa_message_id (a tapped Accept is a plain yes, decision 68); rfq_outcome.how gains 'whatsapp'.

CREATE TABLE whatsapp_connection (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              uuid NOT NULL REFERENCES company (id),
  purpose                text NOT NULL CHECK (purpose IN ('customer', 'staff')),
  route                  text NOT NULL DEFAULT 'direct' CHECK (route = 'direct'),
  phone_number_id        text NOT NULL CHECK (phone_number_id ~ '^[0-9]{5,30}$'),
  account_id             text CHECK (account_id IS NULL OR account_id ~ '^[0-9]{5,30}$'),
  last_four              text CHECK (last_four IS NULL OR last_four ~ '^[0-9]{4}$'),
  token_sealed           text CHECK (token_sealed IS NULL OR length(token_sealed) <= 4000),
  app_secret_sealed      text CHECK (app_secret_sealed IS NULL OR length(app_secret_sealed) <= 1000),
  verify_hash            text CHECK (verify_hash IS NULL OR length(verify_hash) = 64),
  status                 text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'connected', 'restricted', 'disconnected')),
  enabled                boolean NOT NULL DEFAULT false,
  templates_allowed      boolean NOT NULL DEFAULT true,
  last_webhook_at        timestamptz,
  last_account_update_at timestamptz,
  created_by             text NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, purpose)
);
SELECT app_enable_tenant_rls('whatsapp_connection');
GRANT SELECT, INSERT, UPDATE ON whatsapp_connection TO spot_app;

CREATE TABLE whatsapp_registry (
  key_hash        text PRIMARY KEY CHECK (length(key_hash) = 64),
  tenant_id       uuid NOT NULL REFERENCES company (id),
  connection_id   uuid NOT NULL UNIQUE REFERENCES whatsapp_connection (id)
);
GRANT SELECT, INSERT ON whatsapp_registry TO spot_app;

CREATE TABLE wa_party (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES company (id),
  connection_id         uuid NOT NULL,
  number_sealed         text CHECK (number_sealed IS NULL OR length(number_sealed) <= 400),
  number_hmac           text CHECK (number_hmac IS NULL OR length(number_hmac) = 64),
  bsuid                 text CHECK (bsuid IS NULL OR (length(bsuid) BETWEEN 1 AND 100)),
  profile_name_sealed   text CHECK (profile_name_sealed IS NULL OR length(profile_name_sealed) <= 1000),
  contact_id            uuid,
  contact_confirmed_by  uuid,
  contact_confirmed_at  timestamptz,
  opt_in_source         text CHECK (opt_in_source IS NULL OR opt_in_source IN ('in_writing', 'website', 'by_phone', 'in_person', 'company_form')),
  opt_in_at             timestamptz,
  opt_in_text_version   text CHECK (opt_in_text_version IS NULL OR opt_in_text_version ~ '^[A-Za-z0-9._-]{1,32}$'),
  opt_in_by             uuid,
  stopped_at            timestamptz,
  stop_unsure           boolean NOT NULL DEFAULT false,
  last_inbound_at       timestamptz,
  not_for_us_by         uuid,
  not_for_us_at         timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT wa_party_has_key CHECK (number_hmac IS NOT NULL OR bsuid IS NOT NULL),
  CONSTRAINT wa_party_opt_in_whole CHECK ((opt_in_at IS NULL) = (opt_in_source IS NULL) AND (opt_in_at IS NULL) = (opt_in_by IS NULL)),
  CONSTRAINT wa_party_contact_whole CHECK (contact_id IS NULL OR (contact_confirmed_by IS NOT NULL AND contact_confirmed_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES whatsapp_connection (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES customer_contact (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_confirmed_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, opt_in_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, not_for_us_by) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('wa_party');
CREATE UNIQUE INDEX wa_party_number_uq ON wa_party (tenant_id, connection_id, number_hmac) WHERE number_hmac IS NOT NULL;
CREATE UNIQUE INDEX wa_party_bsuid_uq ON wa_party (tenant_id, connection_id, bsuid) WHERE number_hmac IS NULL AND bsuid IS NOT NULL;
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_party TO spot_app;

CREATE TABLE wa_message (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES company (id),
  party_id        uuid NOT NULL,
  direction       text NOT NULL CHECK (direction IN ('in', 'out')),
  wamid           text CHECK (wamid IS NULL OR (length(wamid) BETWEEN 1 AND 200)),
  kind            text NOT NULL CHECK (kind IN ('text', 'image', 'document', 'audio', 'voice', 'video', 'sticker', 'location', 'contacts', 'button', 'interactive', 'template', 'reaction', 'unsupported')),
  body_sealed     text CHECK (body_sealed IS NULL OR length(body_sealed) <= 40000),
  media_mime      text CHECK (media_mime IS NULL OR media_mime ~ '^[a-z]+/[A-Za-z0-9.+_-]{1,80}$'),
  media_size      bigint CHECK (media_size IS NULL OR media_size >= 0),
  status          text NOT NULL CHECK (status IN ('received', 'sending', 'sent', 'delivered', 'read', 'failed')),
  error           text CHECK (error IS NULL OR length(error) <= 200),
  reply_to_wamid  text CHECK (reply_to_wamid IS NULL OR (length(reply_to_wamid) BETWEEN 1 AND 200)),
  button_id       text CHECK (button_id IS NULL OR (length(button_id) BETWEEN 1 AND 200)),
  sent_by         uuid,
  template_name   text CHECK (template_name IS NULL OR template_name ~ '^[a-z0-9_]{1,64}$'),
  content_hash    text CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$'),
  rfq_id          uuid,
  rfq_message_id  uuid,
  sorted          text CHECK (sorted IS NULL OR sorted IN ('rfq', 'possible', 'ordinary', 'answer', 'stop')),
  sorted_at       timestamptz,
  at              timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  revoked_at      timestamptz,
  edited_at       timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT wa_message_out_by_person CHECK (direction = 'in' OR sent_by IS NOT NULL),
  CONSTRAINT wa_message_in_received CHECK (direction = 'out' OR (status = 'received' AND sent_by IS NULL)),
  FOREIGN KEY (tenant_id, party_id) REFERENCES wa_party (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, sent_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_message_id) REFERENCES rfq_message (tenant_id, id)
);
SELECT app_enable_tenant_rls('wa_message');
CREATE UNIQUE INDEX wa_message_wamid_uq ON wa_message (tenant_id, wamid) WHERE wamid IS NOT NULL;
CREATE INDEX wa_message_party_idx ON wa_message (tenant_id, party_id, at DESC);
CREATE INDEX wa_message_rfq_idx ON wa_message (tenant_id, rfq_id, at DESC) WHERE rfq_id IS NOT NULL;
CREATE INDEX wa_message_unsorted_idx ON wa_message (tenant_id, created_at) WHERE direction = 'in' AND sorted IS NULL;
CREATE INDEX wa_message_expiry_idx ON wa_message (tenant_id, expires_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_message TO spot_app;

CREATE TABLE wa_media (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES company (id),
  message_id      uuid NOT NULL,
  meta_media_id   text NOT NULL CHECK (length(meta_media_id) BETWEEN 1 AND 200),
  declared_mime   text CHECK (declared_mime IS NULL OR declared_mime ~ '^[a-z]+/[A-Za-z0-9.+_-]{1,80}$'),
  kind            text NOT NULL DEFAULT 'file' CHECK (kind IN ('image', 'pdf', 'audio', 'file')),
  size            bigint CHECK (size IS NULL OR size >= 0),
  sha256          text CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'stored', 'refused_malware', 'scan_failed', 'too_large', 'fetch_failed', 'not_stored', 'deleted')),
  reason          text CHECK (reason IS NULL OR length(reason) <= 200),
  scanned_by      text CHECK (scanned_by IS NULL OR length(scanned_by) <= 100),
  object_key      text CHECK (object_key IS NULL OR length(object_key) <= 300),
  tries           integer NOT NULL DEFAULT 0 CHECK (tries >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, message_id),
  CONSTRAINT wa_media_stored_whole CHECK (status <> 'stored' OR (object_key IS NOT NULL AND sha256 IS NOT NULL AND scanned_by IS NOT NULL)),
  FOREIGN KEY (tenant_id, message_id) REFERENCES wa_message (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('wa_media');
CREATE INDEX wa_media_pending_idx ON wa_media (tenant_id, created_at) WHERE status = 'pending';
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_media TO spot_app;

CREATE TABLE wa_template (
  tenant_id       uuid NOT NULL REFERENCES company (id),
  connection_id   uuid NOT NULL,
  name            text NOT NULL CHECK (name ~ '^[a-z0-9_]{1,64}$'),
  language        text NOT NULL CHECK (language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  category        text CHECK (category IS NULL OR category IN ('utility', 'marketing', 'authentication')),
  status          text NOT NULL CHECK (status IN ('approved', 'pending', 'rejected', 'paused', 'disabled')),
  quality         text NOT NULL DEFAULT 'unknown' CHECK (quality IN ('green', 'yellow', 'red', 'unknown')),
  held            boolean NOT NULL DEFAULT false,
  held_reason     text CHECK (held_reason IS NULL OR held_reason IN ('reclassified', 'paused', 'red')),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wa_template_held_why CHECK (held = (held_reason IS NOT NULL)),
  PRIMARY KEY (tenant_id, connection_id, name, language),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES whatsapp_connection (tenant_id, id)
);
SELECT app_enable_tenant_rls('wa_template');
GRANT SELECT, INSERT, UPDATE ON wa_template TO spot_app;

ALTER TABLE company_setting ADD COLUMN whatsapp_retention_days integer NOT NULL DEFAULT 30 CHECK (whatsapp_retention_days BETWEEN 7 AND 90);
ALTER TABLE company_setting ADD COLUMN whatsapp_quiet_minutes integer NOT NULL DEFAULT 2 CHECK (whatsapp_quiet_minutes BETWEEN 0 AND 60);

ALTER TABLE rfq DROP CONSTRAINT rfq_source_check;
ALTER TABLE rfq ADD CONSTRAINT rfq_source_check CHECK (source IN ('common_mailbox', 'own_mailbox', 'inside_mail', 'form', 'paste', 'whatsapp'));
ALTER TABLE rfq ADD COLUMN wa_party_id uuid;
ALTER TABLE rfq ADD CONSTRAINT rfq_wa_party_fk FOREIGN KEY (tenant_id, wa_party_id) REFERENCES wa_party (tenant_id, id);

ALTER TABLE rfq_message ADD COLUMN channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'whatsapp'));
ALTER TABLE rfq_message ADD COLUMN wa_template text CHECK (wa_template IS NULL OR wa_template ~ '^[a-z0-9_]{1,64}$');
ALTER TABLE rfq_message ADD COLUMN wa_body text CHECK (wa_body IS NULL OR (length(wa_body) BETWEEN 1 AND 1024));
ALTER TABLE rfq_message ADD CONSTRAINT rfq_message_whatsapp_body CHECK (channel = 'email' OR wa_body IS NOT NULL);

ALTER TABLE customer_answer ADD COLUMN source text NOT NULL DEFAULT 'mail' CHECK (source IN ('mail', 'whatsapp_text', 'whatsapp_button'));
ALTER TABLE customer_answer ADD COLUMN wa_message_id uuid;
ALTER TABLE customer_answer ADD CONSTRAINT customer_answer_wa_message_fk FOREIGN KEY (tenant_id, wa_message_id) REFERENCES wa_message (tenant_id, id) ON DELETE SET NULL (wa_message_id);
CREATE UNIQUE INDEX customer_answer_wa_once_uq ON customer_answer (tenant_id, wa_message_id) WHERE wa_message_id IS NOT NULL;

ALTER TABLE rfq_outcome DROP CONSTRAINT rfq_outcome_how_check;
ALTER TABLE rfq_outcome ADD CONSTRAINT rfq_outcome_how_check CHECK (how IN ('mail', 'hand', 'system', 'whatsapp'));

-- the data dictionary (decision 47): a comment on every new table and column
COMMENT ON TABLE whatsapp_connection IS 'A WhatsApp line of the company (the customer line or the staff line), connected directly to Meta: its numbers, its sealed secrets and whether it is switched on (the Admin''s).';
COMMENT ON TABLE whatsapp_registry IS 'Lookup of a WhatsApp webhook''s connection key (its hash) to its company, read before the company is known. IDs only.';
COMMENT ON TABLE wa_party IS 'One customer number on the WhatsApp customer line: the number sealed, its lookup hash, the opt-in a person recorded, a STOP the customer sent and the contact a person linked it to.';
COMMENT ON TABLE wa_message IS 'One WhatsApp message on the customer line, its text sealed and deleted after the retention days the Admin set (decision 33). An outgoing one was always pressed by a person.';
COMMENT ON TABLE wa_template IS 'A WhatsApp message template of the line and its status at Meta (only an approved one may be sent outside the 24-hour window).';
COMMENT ON COLUMN whatsapp_connection.id IS 'The identifier of the line.';
COMMENT ON COLUMN whatsapp_connection.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN whatsapp_connection.purpose IS 'Which line this is: customer (customers write to the company) or staff (Aqeel for the team).';
COMMENT ON COLUMN whatsapp_connection.route IS 'How the line is connected to Meta: direct (the only route for now, decision 67).';
COMMENT ON COLUMN whatsapp_connection.phone_number_id IS 'Meta''s identifier of the phone number of the line.';
COMMENT ON COLUMN whatsapp_connection.account_id IS 'Meta''s identifier of the WhatsApp Business account of the line.';
COMMENT ON COLUMN whatsapp_connection.last_four IS 'The last four digits of the line''s number, shown to the Admin.';
COMMENT ON COLUMN whatsapp_connection.token_sealed IS 'The access token of the line, sealed with the WA key ring; never shown or logged. [secret]';
COMMENT ON COLUMN whatsapp_connection.app_secret_sealed IS 'The app secret the webhook signatures are checked with, sealed with the WA key ring; never shown or logged. [secret]';
COMMENT ON COLUMN whatsapp_connection.verify_hash IS 'The hash of the value Meta''s webhook handshake must present. [security]';
COMMENT ON COLUMN whatsapp_connection.status IS 'The state of the connection: pending, connected, restricted or disconnected.';
COMMENT ON COLUMN whatsapp_connection.enabled IS 'Whether the line is switched on (the Admin''s switch; off until the Admin turns it on).';
COMMENT ON COLUMN whatsapp_connection.templates_allowed IS 'Whether templates may be sent on this line (switched off when Meta restricts the account or a template, until the Admin looks).';
COMMENT ON COLUMN whatsapp_connection.last_webhook_at IS 'When Meta last delivered a webhook for this line (UTC).';
COMMENT ON COLUMN whatsapp_connection.last_account_update_at IS 'When Meta last reported a change to the account (UTC).';
COMMENT ON COLUMN whatsapp_connection.created_by IS 'Who connected the line.';
COMMENT ON COLUMN whatsapp_connection.created_at IS 'When the line was connected (UTC).';
COMMENT ON COLUMN whatsapp_connection.updated_at IS 'When the line was last changed (UTC).';
COMMENT ON COLUMN whatsapp_registry.key_hash IS 'The hash of the unguessable key in the line''s webhook address. [security]';
COMMENT ON COLUMN whatsapp_registry.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN whatsapp_registry.connection_id IS 'The line the key belongs to.';
COMMENT ON COLUMN wa_party.id IS 'The identifier of the customer number.';
COMMENT ON COLUMN wa_party.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN wa_party.connection_id IS 'The line the number wrote to.';
COMMENT ON COLUMN wa_party.number_sealed IS 'The customer''s WhatsApp number, sealed with the WA key ring. [personal data]';
COMMENT ON COLUMN wa_party.number_hmac IS 'A keyed hash of the number, to find it again without opening it. [personal data]';
COMMENT ON COLUMN wa_party.bsuid IS 'Meta''s identifier of a customer who uses a WhatsApp username instead of showing the number. [personal data]';
COMMENT ON COLUMN wa_party.profile_name_sealed IS 'The name the customer set in WhatsApp, sealed; never sent to the model. [personal data]';
COMMENT ON COLUMN wa_party.contact_id IS 'The customer contact a person confirmed this number belongs to.';
COMMENT ON COLUMN wa_party.contact_confirmed_by IS 'The person who confirmed the contact.';
COMMENT ON COLUMN wa_party.contact_confirmed_at IS 'When the contact was confirmed (UTC).';
COMMENT ON COLUMN wa_party.opt_in_source IS 'How the customer agreed to WhatsApp messages, as a person recorded it: in_writing, website, by_phone, in_person or company_form.';
COMMENT ON COLUMN wa_party.opt_in_at IS 'When the opt-in was recorded (UTC).';
COMMENT ON COLUMN wa_party.opt_in_text_version IS 'Which version of the consent text the customer agreed to.';
COMMENT ON COLUMN wa_party.opt_in_by IS 'The person who recorded the opt-in.';
COMMENT ON COLUMN wa_party.stopped_at IS 'When the customer asked to stop (STOP or its Arabic words): no template is sent after it.';
COMMENT ON COLUMN wa_party.stop_unsure IS 'The stop was applied although the words were not certain: a person should look.';
COMMENT ON COLUMN wa_party.last_inbound_at IS 'When the customer last wrote: the 24-hour window runs from here (UTC).';
COMMENT ON COLUMN wa_party.not_for_us_by IS 'The coordinator who said "Not for us" to this number''s Possible RFQ (everyone on the line, 12-hour undo).';
COMMENT ON COLUMN wa_party.not_for_us_at IS 'When "Not for us" was said (UTC).';
COMMENT ON COLUMN wa_party.created_at IS 'When the number first wrote (UTC).';
COMMENT ON COLUMN wa_message.id IS 'The identifier of the message.';
COMMENT ON COLUMN wa_message.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN wa_message.party_id IS 'The customer number of the conversation.';
COMMENT ON COLUMN wa_message.direction IS 'in = the customer wrote; out = a person of the company sent it.';
COMMENT ON COLUMN wa_message.wamid IS 'Meta''s identifier of the message (a second delivery of the same id changes nothing).';
COMMENT ON COLUMN wa_message.kind IS 'What the message is: text, image, document, audio, voice, video, sticker, location, contacts, button, interactive, template, reaction or unsupported.';
COMMENT ON COLUMN wa_message.body_sealed IS 'The text of the message (or a caption), sealed with the WA key ring, deleted at expiry or when the customer deletes it. [mail text]';
COMMENT ON COLUMN wa_message.media_mime IS 'The declared type of a photo, document or voice note (its bytes are kept sealed in wa_media, judged by the bytes, never by this).';
COMMENT ON COLUMN wa_message.media_size IS 'The size in bytes of a photo, document or voice note, when Meta gave it.';
COMMENT ON COLUMN wa_message.status IS 'received (in), or sending, sent, delivered, read or failed (out).';
COMMENT ON COLUMN wa_message.error IS 'A short reason when a send failed (never the text).';
COMMENT ON COLUMN wa_message.reply_to_wamid IS 'The message this one replies to (Meta''s identifier).';
COMMENT ON COLUMN wa_message.button_id IS 'The id of the button the customer tapped (made by MARSA: quote, version, hash, accept or ask).';
COMMENT ON COLUMN wa_message.sent_by IS 'The person who pressed Send on an outgoing message.';
COMMENT ON COLUMN wa_message.template_name IS 'The approved template an outgoing message used, outside the 24-hour window.';
COMMENT ON COLUMN wa_message.content_hash IS 'The hash of what the person read before pressing Send.';
COMMENT ON COLUMN wa_message.rfq_id IS 'The RFQ the message belongs to, when it is an RFQ chat.';
COMMENT ON COLUMN wa_message.rfq_message_id IS 'The RFQ draft (the quotation or a template) this outgoing message sent.';
COMMENT ON COLUMN wa_message.sorted IS 'What the rules made of an incoming message: rfq, possible, ordinary, answer (a tapped button) or stop; empty until sorted.';
COMMENT ON COLUMN wa_message.sorted_at IS 'When the rules sorted it (UTC).';
COMMENT ON COLUMN wa_message.at IS 'When the message was written, by the customer''s or Meta''s clock (UTC).';
COMMENT ON COLUMN wa_message.created_at IS 'When MARSA stored it (UTC).';
COMMENT ON COLUMN wa_message.expires_at IS 'When the message is deleted (the retention days the Admin set, decision 33) (UTC).';
COMMENT ON COLUMN wa_message.revoked_at IS 'When the customer deleted the message for everyone: its text was removed then (UTC).';
COMMENT ON COLUMN wa_message.edited_at IS 'When the customer edited the message (UTC).';
COMMENT ON COLUMN wa_template.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN wa_template.connection_id IS 'The line the template belongs to.';
COMMENT ON COLUMN wa_template.name IS 'The template''s name at Meta.';
COMMENT ON COLUMN wa_template.language IS 'The template''s language code (en first, decision 52).';
COMMENT ON COLUMN wa_template.category IS 'Meta''s category of the template as Meta reported it (utility, marketing or authentication); empty until Meta says. Only a utility template is sent.';
COMMENT ON COLUMN wa_template.status IS 'The template''s status at Meta: approved, pending, rejected, paused or disabled.';
COMMENT ON COLUMN wa_template.quality IS 'Meta''s quality rating of the template: green, yellow, red or unknown.';
COMMENT ON COLUMN wa_template.held IS 'Sending this template is switched off (Meta re-classified, paused or rated it red) until the Admin looks.';
COMMENT ON COLUMN wa_template.held_reason IS 'Why the template is held: reclassified, paused or red.';
COMMENT ON COLUMN wa_template.updated_at IS 'When the status was last updated (UTC).';
COMMENT ON COLUMN company_setting.whatsapp_retention_days IS 'How many days WhatsApp message text is kept before it is deleted (decision 33: 7 to 90, default 30; the Admin''s).';
COMMENT ON COLUMN company_setting.whatsapp_quiet_minutes IS 'How long a WhatsApp chat must be quiet before its messages are sorted together (default 2 minutes).';
COMMENT ON COLUMN rfq.wa_party_id IS 'The WhatsApp customer number of an RFQ made from a chat.';
COMMENT ON COLUMN rfq_message.channel IS 'Whether the draft goes by email or on WhatsApp (both through the one Send route).';
COMMENT ON COLUMN rfq_message.wa_body IS 'The words of the draft as they go on WhatsApp (the email words stay beside them, so the channel can be switched back).';
COMMENT ON COLUMN rfq_message.wa_template IS 'The approved WhatsApp template the draft is sent as, when it goes outside the 24-hour window.';
COMMENT ON COLUMN customer_answer.source IS 'Where the answer came from: mail, whatsapp_text or whatsapp_button (a tapped button).';
COMMENT ON COLUMN customer_answer.wa_message_id IS 'The WhatsApp message the answer came from.';
COMMENT ON TABLE wa_media IS 'A photo, document or voice note a customer sent on WhatsApp: malware-scanned, its bytes sealed in the private file store, deleted with its message (decision 33; the owner''s ruling, 8 Dec 2026).';
COMMENT ON COLUMN wa_media.id IS 'The identifier of the file.';
COMMENT ON COLUMN wa_media.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN wa_media.message_id IS 'The WhatsApp message the file came with.';
COMMENT ON COLUMN wa_media.meta_media_id IS 'Meta''s identifier of the file, used once to download it.';
COMMENT ON COLUMN wa_media.declared_mime IS 'The type the sender declared (the file is judged by its bytes, never by this).';
COMMENT ON COLUMN wa_media.kind IS 'What the bytes are: image, pdf, audio (a voice note) or file.';
COMMENT ON COLUMN wa_media.size IS 'The size in bytes.';
COMMENT ON COLUMN wa_media.sha256 IS 'The checksum of the bytes as downloaded (checked again when the file is opened).';
COMMENT ON COLUMN wa_media.status IS 'pending, stored, refused_malware, scan_failed, too_large, fetch_failed, not_stored or deleted.';
COMMENT ON COLUMN wa_media.reason IS 'A short reason when the file was not kept or is not shown.';
COMMENT ON COLUMN wa_media.scanned_by IS 'Which malware scanner checked it, and its answer.';
COMMENT ON COLUMN wa_media.object_key IS 'Where the SEALED bytes are kept in the private file store; empty when nothing is kept.';
COMMENT ON COLUMN wa_media.tries IS 'How many times the download was tried.';
COMMENT ON COLUMN wa_media.created_at IS 'When the file arrived (UTC).';
COMMENT ON COLUMN wa_media.expires_at IS 'When the file is deleted with its message (the Admin''s retention days, decision 33) (UTC).';
