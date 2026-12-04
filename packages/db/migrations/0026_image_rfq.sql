-- 0026: a customer's enquiry that arrived as a scan or a photo (or was read from an image on the New RFQ page).
--   rfq.image_read_fields   per field name read from an image: {"origin": {"evidence": "<the sentence the model transcribed, at most 300 characters>", "attachmentId": "<file name or id>", "by": "image" | "person"}}.
--                           Empty ({}) for an RFQ no image was read for. The evidence is the customer's own words from the attachment, kept short and shown only to staff who may edit the RFQ (same class as partner quote evidence).
--   rfq.image_confirmed_by / _at   the person who checked the fields against the attachment, and when. Partner requests cannot start while image_read_fields is not empty and this is null.
ALTER TABLE rfq ADD COLUMN image_read_fields jsonb NOT NULL DEFAULT '{}';
ALTER TABLE rfq ADD COLUMN image_confirmed_by uuid;
ALTER TABLE rfq ADD COLUMN image_confirmed_at timestamptz;
ALTER TABLE rfq ADD CONSTRAINT rfq_image_confirmed_by_fk FOREIGN KEY (tenant_id, image_confirmed_by) REFERENCES app_user (tenant_id, id);
ALTER TABLE rfq ADD CONSTRAINT rfq_image_confirm_chk CHECK (image_confirmed_by IS NULL OR image_confirmed_at IS NOT NULL);
ALTER TABLE rfq ADD CONSTRAINT rfq_image_fields_chk CHECK (jsonb_typeof(image_read_fields) = 'object');
