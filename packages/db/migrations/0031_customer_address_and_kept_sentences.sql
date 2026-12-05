-- 0031: (1) whether the customer's address is confirmed, and the addresses written inside an instruction; (2) the 300-character cap on each kept sentence of customer mail.
--
-- (1) Addresses (owner item 2). An address inside an instruction ("send", "forward", "cc", "reply to", "copy", "أرسل", "حوّل", "نسخة", "رد على", "انسخ") is never taken as the customer's:
--     it is listed in rfq.mentioned_emails and shown as "address mentioned in the text, not used". A customer address is confirmed automatically only when it is the VERIFIED sender of
--     the mail the RFQ was made from; every other source (an unverified sender, a forward with or without a header, a plain request from inside, pasted or typed text) is "address not
--     confirmed" until a person confirms it (one click, recorded with who and when). The one send route refuses a quotation, the customer questions and a customer reminder to an
--     address that is not confirmed.
--   rfq.customer_email_source        where customer_email came from
--   rfq.customer_email_confirmed_at  when it was confirmed (the verified sender: the time the RFQ was made)
--   rfq.customer_email_confirmed_by  the person who confirmed it; NULL when it was the verified sender of the mail
--   A change of customer_email clears the confirmation (the trigger below), unless the same statement confirms the new address.
ALTER TABLE rfq ADD COLUMN customer_email_source text
  CHECK (customer_email_source IS NULL OR customer_email_source IN ('verified_sender', 'unverified_sender', 'forward_header', 'forward_no_header', 'inside_request', 'pasted', 'typed'));
ALTER TABLE rfq ADD COLUMN customer_email_confirmed_at timestamptz;
ALTER TABLE rfq ADD COLUMN customer_email_confirmed_by uuid;
ALTER TABLE rfq ADD COLUMN mentioned_emails text[] NOT NULL DEFAULT '{}' CHECK (cardinality(mentioned_emails) <= 10);
ALTER TABLE rfq ADD CONSTRAINT rfq_customer_email_confirmed_by_fk FOREIGN KEY (tenant_id, customer_email_confirmed_by) REFERENCES app_user (tenant_id, id);
ALTER TABLE rfq ADD CONSTRAINT rfq_customer_email_confirm_chk CHECK (customer_email_confirmed_by IS NULL OR customer_email_confirmed_at IS NOT NULL);

-- RFQs made before this migration from an outside sender whose sender check passed: that address was the verified sender.
UPDATE rfq SET customer_email_source = CASE WHEN unverified_sender THEN 'unverified_sender' ELSE 'verified_sender' END,
               customer_email_confirmed_at = CASE WHEN unverified_sender THEN NULL ELSE created_at END
 WHERE customer_email IS NOT NULL AND source IN ('common_mailbox', 'own_mailbox');
UPDATE rfq SET customer_email_source = CASE source WHEN 'inside_mail' THEN CASE WHEN forwarded_by_email IS NOT NULL THEN 'forward_header' ELSE 'inside_request' END WHEN 'paste' THEN 'pasted' ELSE 'typed' END
 WHERE customer_email IS NOT NULL AND customer_email_source IS NULL;

CREATE FUNCTION rfq_customer_email_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.customer_email IS DISTINCT FROM OLD.customer_email AND NEW.customer_email_confirmed_at IS NOT DISTINCT FROM OLD.customer_email_confirmed_at THEN
    NEW.customer_email_confirmed_at := NULL;
    NEW.customer_email_confirmed_by := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rfq_customer_email_changed BEFORE UPDATE OF customer_email ON rfq FOR EACH ROW EXECUTE FUNCTION rfq_customer_email_changed();

-- (2) Kept sentences (owner item 6): "the full text of customer mail is not stored; short sentences that support a value are". Each kept sentence is at most 300 characters.
--   rfq.image_read_fields.*.evidence                 the sentence an image read was taken from
--   rfq.flags / assumptions / open_questions [].text  the notes shown on the RFQ, which may quote the customer's words
--   lane_review.evidence_text (customer_named_second_leg)  the customer's phrase that names a second leg
-- Rows written before the cap are cut to 300 characters first, so the checks hold for every row.
CREATE FUNCTION kept_texts_short(j jsonb, k text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE jsonb_typeof(j)
    WHEN 'array'  THEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j) e WHERE jsonb_typeof(e) = 'object' AND char_length(coalesce(e ->> k, '')) > 300)
    WHEN 'object' THEN NOT EXISTS (SELECT 1 FROM jsonb_each(j) e WHERE jsonb_typeof(e.value) = 'object' AND char_length(coalesce(e.value ->> k, '')) > 300)
    ELSE true END
$$;
CREATE FUNCTION kept_texts_cut(j jsonb, k text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE jsonb_typeof(j)
    WHEN 'array'  THEN coalesce((SELECT jsonb_agg(CASE WHEN jsonb_typeof(e) = 'object' AND char_length(coalesce(e ->> k, '')) > 300 THEN jsonb_set(e, ARRAY[k], to_jsonb(left(e ->> k, 300))) ELSE e END ORDER BY n)
                                   FROM jsonb_array_elements(j) WITH ORDINALITY AS t(e, n)), '[]'::jsonb)
    WHEN 'object' THEN coalesce((SELECT jsonb_object_agg(e.key, CASE WHEN jsonb_typeof(e.value) = 'object' AND char_length(coalesce(e.value ->> k, '')) > 300 THEN jsonb_set(e.value, ARRAY[k], to_jsonb(left(e.value ->> k, 300))) ELSE e.value END)
                                   FROM jsonb_each(j) e), '{}'::jsonb)
    ELSE j END
$$;
UPDATE rfq SET image_read_fields = kept_texts_cut(image_read_fields, 'evidence') WHERE NOT kept_texts_short(image_read_fields, 'evidence');
UPDATE rfq SET flags = kept_texts_cut(flags, 'text') WHERE NOT kept_texts_short(flags, 'text');
UPDATE rfq SET assumptions = kept_texts_cut(assumptions, 'text') WHERE NOT kept_texts_short(assumptions, 'text');
UPDATE rfq SET open_questions = kept_texts_cut(open_questions, 'text') WHERE NOT kept_texts_short(open_questions, 'text');
UPDATE lane_review SET evidence_text = left(evidence_text, 300) WHERE kind = 'customer_named_second_leg' AND char_length(evidence_text) > 300;
DROP FUNCTION kept_texts_cut(jsonb, text);

ALTER TABLE rfq ADD CONSTRAINT rfq_image_evidence_short_chk CHECK (kept_texts_short(image_read_fields, 'evidence'));
ALTER TABLE rfq ADD CONSTRAINT rfq_notes_short_chk CHECK (kept_texts_short(flags, 'text') AND kept_texts_short(assumptions, 'text') AND kept_texts_short(open_questions, 'text'));
ALTER TABLE lane_review ADD CONSTRAINT lane_review_customer_words_short_chk CHECK (kind <> 'customer_named_second_leg' OR evidence_text IS NULL OR char_length(evidence_text) <= 300);
