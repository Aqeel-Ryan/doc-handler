-- 0059: "Ask a colleague" (DECISIONS 48; round 1.5 of batch 1).
-- A coordinator asks a colleague INSIDE the company a question about an RFQ, by a mail that MARSA only DRAFTS: it is an rfq_message of the new kind 'colleague_question' (recipient_basis 'manual'),
-- read by the person and sent by a person through the ONE Send route like every other message. The colleague's reply links to the RFQ by its thread (rfq_mail_link and rfq_mail_ref, as every reply does).
-- The text of the colleague's reply is NOT stored: only the identifiers of that mail (rfq_mail_ref) and what the coordinator ENTERS afterwards (the answer, at most 500 characters, and a structured yes/no or figure
-- where the template has one), with who entered it, when, and from which colleague mail. No model reads the colleague's reply.
-- The kind CHECK is widened by name (as 0042 did); the other kinds and every row are untouched.
ALTER TABLE rfq_message DROP CONSTRAINT rfq_message_kind_check;
ALTER TABLE rfq_message ADD CONSTRAINT rfq_message_kind_check CHECK (kind IN ('customer_questions', 'customer_reply', 'quotation', 'partner_request', 'partner_reminder', 'customer_reminder', 'partner_followup', 'rfq_forward', 'colleague_question'));

CREATE TABLE colleague_question (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES company (id),
  rfq_id           uuid NOT NULL,
  message_id       uuid NOT NULL,
  template         text NOT NULL CHECK (template IN ('space_cutoff', 'cargo_acceptance', 'duty_estimate', 'customer_account', 'other')),
  flag_kind        text CHECK (flag_kind IS NULL OR flag_kind IN ('long_piece', 'heavy_piece', 'not_stackable', 'dangerous_goods', 'temperature')),
  to_addr          text NOT NULL CHECK (to_addr = lower(btrim(to_addr)) AND char_length(to_addr) <= 320 AND to_addr LIKE '%_@_%'),
  asked_by         uuid NOT NULL,
  asked_at         timestamptz NOT NULL DEFAULT now(),
  replied_at       timestamptz,
  reply_ref_id     uuid,
  answer_text      text CHECK (answer_text IS NULL OR char_length(answer_text) <= 500),
  answer_yes_no    text CHECK (answer_yes_no IS NULL OR answer_yes_no IN ('yes', 'no')),
  answer_figure    numeric CHECK (answer_figure IS NULL OR (answer_figure >= 0 AND answer_figure < 1000000000)),
  answer_unit      text CHECK (answer_unit IS NULL OR answer_unit ~ '^[A-Za-z%/ ]{1,12}$'),
  answered_by      uuid,
  answered_at      timestamptz,
  answer_ref_id    uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, message_id),
  CONSTRAINT colleague_answer_whole CHECK ((answered_at IS NULL) = (answered_by IS NULL) AND (answered_at IS NULL) = (answer_text IS NULL)),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, message_id) REFERENCES rfq_message (tenant_id, id),
  FOREIGN KEY (tenant_id, asked_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, answered_by) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, reply_ref_id) REFERENCES rfq_mail_ref (tenant_id, id),
  FOREIGN KEY (tenant_id, answer_ref_id) REFERENCES rfq_mail_ref (tenant_id, id)
);
SELECT app_enable_tenant_rls('colleague_question');
CREATE INDEX colleague_question_rfq_idx ON colleague_question (tenant_id, rfq_id, asked_at DESC);
GRANT SELECT, INSERT, UPDATE ON colleague_question TO spot_app;   -- never DELETE

-- the data dictionary (decision 47): a comment on every new table and column
COMMENT ON TABLE colleague_question IS 'A question a coordinator asked a colleague inside the company about an RFQ, and the answer the coordinator entered (the colleague''s mail text is not stored).';
COMMENT ON COLUMN colleague_question.id IS 'The identifier of the question.';
COMMENT ON COLUMN colleague_question.tenant_id IS 'The company this question belongs to.';
COMMENT ON COLUMN colleague_question.rfq_id IS 'The RFQ the question is about.';
COMMENT ON COLUMN colleague_question.message_id IS 'The draft mail (rfq_message of kind colleague_question) that carries the question.';
COMMENT ON COLUMN colleague_question.template IS 'Which question template was used: space_cutoff, cargo_acceptance, duty_estimate, customer_account or other.';
COMMENT ON COLUMN colleague_question.flag_kind IS 'The cargo-fit flag the question was asked from (long_piece, heavy_piece, not_stackable, dangerous_goods, temperature), or empty.';
COMMENT ON COLUMN colleague_question.to_addr IS 'The colleague''s address the question is addressed to (always inside the company). [personal data]';
COMMENT ON COLUMN colleague_question.asked_by IS 'The coordinator who asked.';
COMMENT ON COLUMN colleague_question.asked_at IS 'When the question was drafted. A moment in time, stored in UTC.';
COMMENT ON COLUMN colleague_question.replied_at IS 'When the colleague''s reply was linked to the RFQ by its thread, or empty while no reply has arrived. A moment in time, stored in UTC.';
COMMENT ON COLUMN colleague_question.reply_ref_id IS 'The identifier record (rfq_mail_ref) of the colleague''s reply mail; the mail text itself is not stored.';
COMMENT ON COLUMN colleague_question.answer_text IS 'The answer the coordinator entered, at most 500 characters. [mail text]';
COMMENT ON COLUMN colleague_question.answer_yes_no IS 'A structured yes or no entered with the answer, where the template has one.';
COMMENT ON COLUMN colleague_question.answer_figure IS 'A structured figure entered with the answer (for example a duty estimate), where the template has one.';
COMMENT ON COLUMN colleague_question.answer_unit IS 'The unit or currency of the figure (up to 12 letters).';
COMMENT ON COLUMN colleague_question.answered_by IS 'The coordinator who entered the answer.';
COMMENT ON COLUMN colleague_question.answered_at IS 'When the answer was entered. A moment in time, stored in UTC.';
COMMENT ON COLUMN colleague_question.answer_ref_id IS 'The colleague mail (rfq_mail_ref) the coordinator entered the answer from, or empty when it was not from a mail.';
