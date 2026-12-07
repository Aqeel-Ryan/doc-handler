-- 0065: After Won (decisions 16, 38, 43, 47; round 2.3 of batch 2). Additive and reversible: new tables and nullable columns only; no applied migration is edited and no row is changed.
-- 1. company_document: the Owner's partner protection document, uploaded once for the whole company and replaced when needed (a new version row; the old one is stamped, never deleted).
-- 2. booking_leg: one chosen partner on the accepted option of a WON RFQ ("a leg"). Its STATE is not stored: it is worked out from these facts and from the messages and replies (packages/outcome/src/service/booking.ts).
--    Typed words on a leg are at most 300 characters and are a person's own; nothing from a partner's mail is copied into a leg.
-- 3. message_file: the company document attached to a partner message, with the sha256 the message hash covers.
-- 4. rfq: booking_confirmed_at (every leg's confirmation was sent), handover_moment (the person's ask-once choice 1, copied at Won so a later change applies to later RFQs only) and passed_on_at (decision 38).
-- 5. rfq_message.kind: partner_protection and partner_booking (both go to a PARTNER: the no-customer rule applies); rfq_message.leg_id.
-- 6. partner_reply.purpose: a reply to a protection document or a booking confirmation is stored and read by a person; no model reads it for prices.
-- 7. two code lists (decision 47): why a coordinator skipped the protection document, and why a partner declined it. The partner declining the booking reuses ref_decline_reason.
CREATE TABLE ref_protection_skip_reason (
  code  text PRIMARY KEY CHECK (code ~ '^[a-z][a-z_]{0,39}$'),
  label text NOT NULL,
  sort  smallint NOT NULL
);
INSERT INTO ref_protection_skip_reason (code, label, sort) VALUES
  ('partner_known_in_practice', 'We know this partner well', 1),
  ('customer_requested', 'The customer asked for this partner', 2),
  ('urgent', 'The shipment is urgent', 3),
  ('other', 'Another reason', 4);
CREATE TABLE ref_protection_decline_reason (
  code  text PRIMARY KEY CHECK (code ~ '^[a-z][a-z_]{0,39}$'),
  label text NOT NULL,
  sort  smallint NOT NULL
);
INSERT INTO ref_protection_decline_reason (code, label, sort) VALUES
  ('terms_not_accepted', 'The partner does not accept the terms', 1),
  ('not_authorised', 'The person who answered cannot sign', 2),
  ('no_reply_given', 'No reply was given', 3),
  ('other', 'Another reason', 4);
GRANT SELECT ON ref_protection_skip_reason, ref_protection_decline_reason TO spot_app;

CREATE TABLE company_document (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES company (id),
  kind         text NOT NULL CHECK (kind IN ('partner_protection')),
  version      int NOT NULL CHECK (version >= 1),
  filename     varchar(200) NOT NULL,
  mime         text NOT NULL CHECK (mime = 'application/pdf'),
  bytes        int NOT NULL CHECK (bytes > 0 AND bytes <= 10485760),
  sha256       char(64) NOT NULL,
  object_key   text NOT NULL,
  uploaded_by  uuid NOT NULL,
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  replaced_at  timestamptz,
  replaced_by  uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, kind, version),
  CONSTRAINT company_document_replaced_pair CHECK ((replaced_at IS NULL) = (replaced_by IS NULL)),
  FOREIGN KEY (tenant_id, uploaded_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, replaced_by) REFERENCES app_user (tenant_id, id)
);
CREATE UNIQUE INDEX company_document_current_uq ON company_document (tenant_id, kind) WHERE replaced_at IS NULL;
SELECT app_enable_tenant_rls('company_document');
GRANT SELECT, INSERT, UPDATE ON company_document TO spot_app;   -- never DELETE: the history shows which file was in force

CREATE TABLE booking_leg (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                uuid NOT NULL REFERENCES company (id),
  rfq_id                   uuid NOT NULL,
  generation               int NOT NULL DEFAULT 1 CHECK (generation >= 1),
  partner_id               uuid NOT NULL,
  lane_ids                 uuid[] NOT NULL DEFAULT '{}',
  customer_quote_id        uuid,
  quote_version            int,
  partner_quote_id         uuid,
  cases                    text[] NOT NULL DEFAULT '{}' CHECK (cases <@ ARRAY['new_customer', 'new_partner']),
  protection_answer        text CHECK (protection_answer IN ('yes', 'no')),
  answered_by              uuid,
  answered_at              timestamptz,
  skip_reason_code         text REFERENCES ref_protection_skip_reason (code),
  skip_note                varchar(300),
  skip_approval_id         uuid,
  protection_message_id    uuid,
  protection_document_id   uuid,
  protection_declined_at   timestamptz,
  protection_decline_code  text REFERENCES ref_protection_decline_reason (code),
  reply_read_by            uuid,
  reply_read_at            timestamptz,
  booking_declined_at      timestamptz,
  booking_decline_code     text REFERENCES ref_decline_reason (code),
  confirmation_message_id  uuid,
  confirmed_at             timestamptz,
  confirmed_by             uuid,
  confirmed_how            text CHECK (confirmed_how IN ('sent', 'by_hand')),
  booking_number           varchar(60),
  vessel_voyage            varchar(120),
  sailing_date             date,
  cutoff_note              varchar(300),
  cancelled_at             timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, rfq_id, generation, partner_id),
  CONSTRAINT booking_leg_answer_whole CHECK ((protection_answer IS NULL) = (answered_at IS NULL)),
  CONSTRAINT booking_leg_confirmed_whole CHECK ((confirmed_at IS NULL) = (confirmed_how IS NULL)),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id),
  FOREIGN KEY (tenant_id, protection_document_id) REFERENCES company_document (tenant_id, id),
  FOREIGN KEY (tenant_id, protection_message_id) REFERENCES rfq_message (tenant_id, id),
  FOREIGN KEY (tenant_id, confirmation_message_id) REFERENCES rfq_message (tenant_id, id)
);
SELECT app_enable_tenant_rls('booking_leg');
CREATE INDEX booking_leg_rfq_idx ON booking_leg (tenant_id, rfq_id, generation);
CREATE INDEX booking_leg_partner_idx ON booking_leg (tenant_id, partner_id) WHERE confirmed_at IS NOT NULL;
GRANT SELECT, INSERT, UPDATE ON booking_leg TO spot_app;   -- never DELETE

ALTER TABLE rfq_message DROP CONSTRAINT rfq_message_kind_check;
ALTER TABLE rfq_message ADD CONSTRAINT rfq_message_kind_check CHECK (kind IN ('customer_questions', 'customer_reply', 'quotation', 'partner_request', 'partner_reminder', 'customer_reminder', 'partner_followup', 'rfq_forward', 'colleague_question', 'partner_protection', 'partner_booking'));
ALTER TABLE rfq_message ADD COLUMN leg_id uuid;
ALTER TABLE rfq_message ADD CONSTRAINT rfq_message_leg_fk FOREIGN KEY (tenant_id, leg_id) REFERENCES booking_leg (tenant_id, id);

CREATE TABLE message_file (
  message_id          uuid PRIMARY KEY,
  tenant_id           uuid NOT NULL REFERENCES company (id),
  company_document_id uuid NOT NULL,
  filename            varchar(200) NOT NULL,
  sha256              char(64) NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, message_id) REFERENCES rfq_message (tenant_id, id),
  FOREIGN KEY (tenant_id, company_document_id) REFERENCES company_document (tenant_id, id)
);
SELECT app_enable_tenant_rls('message_file');
GRANT SELECT, INSERT, UPDATE ON message_file TO spot_app;   -- never DELETE

ALTER TABLE rfq ADD COLUMN booking_confirmed_at timestamptz;
ALTER TABLE rfq ADD COLUMN handover_moment text CHECK (handover_moment IN ('partner_reply', 'confirmation_sent'));
ALTER TABLE rfq ADD COLUMN passed_on_at timestamptz;
CREATE INDEX rfq_passed_on_idx ON rfq (tenant_id, assignee_id) WHERE passed_on_at IS NOT NULL;

ALTER TABLE partner_reply ADD COLUMN purpose text NOT NULL DEFAULT 'quote' CHECK (purpose IN ('quote', 'protection', 'booking'));

-- the data dictionary (decision 47): a comment on every new table and column
COMMENT ON TABLE ref_protection_skip_reason IS 'The reasons a coordinator may give for skipping the partner protection document (a code list).';
COMMENT ON TABLE ref_protection_decline_reason IS 'The reasons a partner may be recorded as declining the partner protection document (a code list).';
COMMENT ON TABLE company_document IS 'A document the Owner uploaded for the whole company (today the partner protection document); a replacement is a new version and the old one stays on record.';
COMMENT ON TABLE booking_leg IS 'One chosen partner on the accepted option of a won RFQ: the protection document step, the booking confirmation and what a person typed after the partner replied. Its state is worked out from these facts, not stored.';
COMMENT ON TABLE message_file IS 'The company document attached to a draft mail to a partner, with the checksum the message hash covers.';
COMMENT ON COLUMN ref_protection_skip_reason.code IS 'The code of the reason (lower case words joined by underscores).';
COMMENT ON COLUMN ref_protection_skip_reason.label IS 'The words the screen shows for the reason.';
COMMENT ON COLUMN ref_protection_skip_reason.sort IS 'The order the reasons are listed in.';
COMMENT ON COLUMN ref_protection_decline_reason.code IS 'The code of the reason (lower case words joined by underscores).';
COMMENT ON COLUMN ref_protection_decline_reason.label IS 'The words the screen shows for the reason.';
COMMENT ON COLUMN ref_protection_decline_reason.sort IS 'The order the reasons are listed in.';
COMMENT ON COLUMN company_document.id IS 'The identifier of the document version.';
COMMENT ON COLUMN company_document.tenant_id IS 'The company this document belongs to.';
COMMENT ON COLUMN company_document.kind IS 'What the document is (partner_protection).';
COMMENT ON COLUMN company_document.version IS 'The version number: 1 for the first upload, one more for each replacement.';
COMMENT ON COLUMN company_document.filename IS 'The file name the Owner uploaded (up to 200 characters). [personal data]';
COMMENT ON COLUMN company_document.mime IS 'The file type (application/pdf only).';
COMMENT ON COLUMN company_document.bytes IS 'The size of the file in bytes (10 MB at most).';
COMMENT ON COLUMN company_document.sha256 IS 'The SHA-256 checksum of the file.';
COMMENT ON COLUMN company_document.object_key IS 'Where the file is kept in the private file store.';
COMMENT ON COLUMN company_document.uploaded_by IS 'The Owner who uploaded this version.';
COMMENT ON COLUMN company_document.uploaded_at IS 'When this version was uploaded. A moment in time, stored in UTC.';
COMMENT ON COLUMN company_document.replaced_at IS 'When a newer version replaced this one, or empty while it is the current one. A moment in time, stored in UTC.';
COMMENT ON COLUMN company_document.replaced_by IS 'The Owner who replaced it, or empty while it is the current one.';
COMMENT ON COLUMN booking_leg.id IS 'The identifier of the leg.';
COMMENT ON COLUMN booking_leg.tenant_id IS 'The company this leg belongs to.';
COMMENT ON COLUMN booking_leg.rfq_id IS 'The won RFQ the leg belongs to.';
COMMENT ON COLUMN booking_leg.generation IS 'Which win of the RFQ this leg belongs to: 1 for the first, one more after a reopen and a new win.';
COMMENT ON COLUMN booking_leg.partner_id IS 'The freight partner the leg books with.';
COMMENT ON COLUMN booking_leg.lane_ids IS 'The lanes of the RFQ this partner prices.';
COMMENT ON COLUMN booking_leg.customer_quote_id IS 'The quotation the customer accepted.';
COMMENT ON COLUMN booking_leg.quote_version IS 'The version number of the accepted quotation.';
COMMENT ON COLUMN booking_leg.partner_quote_id IS 'The partner quote the accepted option rests on for this partner.';
COMMENT ON COLUMN booking_leg.cases IS 'Which protection cases applied when the RFQ was won (new_customer, new_partner); frozen then.';
COMMENT ON COLUMN booking_leg.protection_answer IS 'The coordinator''s answer to "send the protection document first?": yes or no.';
COMMENT ON COLUMN booking_leg.answered_by IS 'The person who answered.';
COMMENT ON COLUMN booking_leg.answered_at IS 'When they answered. A moment in time, stored in UTC.';
COMMENT ON COLUMN booking_leg.skip_reason_code IS 'Why the document was skipped (a code). Code list: ref_protection_skip_reason.';
COMMENT ON COLUMN booking_leg.skip_note IS 'A short note a person typed with the skip (300 characters at most). [personal data]';
COMMENT ON COLUMN booking_leg.skip_approval_id IS 'The manager approval request for the skip, when a manager was asked.';
COMMENT ON COLUMN booking_leg.protection_message_id IS 'The mail to the partner that carries the protection document.';
COMMENT ON COLUMN booking_leg.protection_document_id IS 'The company document version attached to that mail.';
COMMENT ON COLUMN booking_leg.protection_declined_at IS 'When a person recorded that the partner declined the document. A moment in time, stored in UTC.';
COMMENT ON COLUMN booking_leg.protection_decline_code IS 'Why the partner declined the document (a code). Code list: ref_protection_decline_reason.';
COMMENT ON COLUMN booking_leg.reply_read_by IS 'The person who ticked that they read the partner''s reply.';
COMMENT ON COLUMN booking_leg.reply_read_at IS 'When they ticked it. A moment in time, stored in UTC.';
COMMENT ON COLUMN booking_leg.booking_declined_at IS 'When a person recorded that the partner declined the booking. A moment in time, stored in UTC.';
COMMENT ON COLUMN booking_leg.booking_decline_code IS 'Why the partner declined the booking (a code). Code list: ref_decline_reason.';
COMMENT ON COLUMN booking_leg.confirmation_message_id IS 'The booking confirmation mail to the partner.';
COMMENT ON COLUMN booking_leg.confirmed_at IS 'When the booking confirmation was sent, or recorded as sent by hand. A moment in time, stored in UTC.';
COMMENT ON COLUMN booking_leg.confirmed_by IS 'The person who sent it or recorded it.';
COMMENT ON COLUMN booking_leg.confirmed_how IS 'How the leg was confirmed: sent (through MARSA) or by_hand (the person sent it from their own mail and recorded it).';
COMMENT ON COLUMN booking_leg.booking_number IS 'The booking number a person typed after the partner replied (60 characters at most). [personal data]';
COMMENT ON COLUMN booking_leg.vessel_voyage IS 'The vessel and voyage a person typed (120 characters at most). [personal data]';
COMMENT ON COLUMN booking_leg.sailing_date IS 'The sailing date a person typed. A calendar date in the company''s time zone (company_setting.timezone).';
COMMENT ON COLUMN booking_leg.cutoff_note IS 'The cut-off times a person typed (300 characters at most). [personal data]';
COMMENT ON COLUMN booking_leg.cancelled_at IS 'When the leg was cancelled because the RFQ was reopened. A moment in time, stored in UTC.';
COMMENT ON COLUMN booking_leg.created_at IS 'When the leg was created (when the RFQ was won). A moment in time, stored in UTC.';
COMMENT ON COLUMN message_file.message_id IS 'The draft mail the file is attached to.';
COMMENT ON COLUMN message_file.tenant_id IS 'The company this belongs to.';
COMMENT ON COLUMN message_file.company_document_id IS 'The company document version that is attached.';
COMMENT ON COLUMN message_file.filename IS 'The file name shown on the mail (up to 200 characters). [personal data]';
COMMENT ON COLUMN message_file.sha256 IS 'The checksum of the attached file, covered by the message hash.';
COMMENT ON COLUMN message_file.created_at IS 'When the file was attached. A moment in time, stored in UTC.';
COMMENT ON COLUMN rfq.booking_confirmed_at IS 'When every leg of the won RFQ had its booking confirmation sent. A moment in time, stored in UTC.';
COMMENT ON COLUMN rfq.handover_moment IS 'The coordinator''s choice, copied when the RFQ was won, for when it moves to "Passed on by me": partner_reply or confirmation_sent.';
COMMENT ON COLUMN rfq.passed_on_at IS 'When the RFQ moved to "Passed on by me" for its assignee. A moment in time, stored in UTC.';
COMMENT ON COLUMN rfq_message.leg_id IS 'The booking leg a protection or booking mail belongs to.';
COMMENT ON COLUMN partner_reply.purpose IS 'What the reply answers: quote (a rate request), protection (the protection document) or booking (the booking confirmation). Only a quote reply is read for prices.';
