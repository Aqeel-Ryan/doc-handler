-- 0023: reading scanned files and photos. A price read from a page image has no text to check the figures against:
--   partner_quote.read_from_image    true when the figures were read from an image (never the automatic suggestion; cannot be chosen until a person confirms).
--   partner_quote.image_confirmed_by / _at   the person who checked the figures against the attachment, and when (one click, recorded).
--   partner_quote.image_files        the file names / ids the reading came from.
--   partner_reply_file.read_status   'read' | 'not_read' | 'text' per attached file; read_note says why a file was not read.
--   company_setting.image_reads_per_day   daily cap on image reads (each image counts as one); 0 switches reading images off.
ALTER TABLE partner_quote ADD COLUMN read_from_image boolean NOT NULL DEFAULT false;
ALTER TABLE partner_quote ADD COLUMN image_confirmed_by uuid;
ALTER TABLE partner_quote ADD COLUMN image_confirmed_at timestamptz;
ALTER TABLE partner_quote ADD COLUMN image_files jsonb NOT NULL DEFAULT '[]';
ALTER TABLE partner_quote ADD CONSTRAINT partner_quote_image_confirmed_by_fk
  FOREIGN KEY (tenant_id, image_confirmed_by) REFERENCES app_user (tenant_id, id);
ALTER TABLE partner_quote ADD CONSTRAINT partner_quote_image_confirm_chk
  CHECK (NOT read_from_image OR image_confirmed_by IS NULL OR image_confirmed_at IS NOT NULL);
ALTER TABLE partner_reply_file ADD COLUMN read_status text CHECK (read_status IN ('read', 'not_read', 'text'));
ALTER TABLE partner_reply_file ADD COLUMN read_note text;
ALTER TABLE company_setting ADD COLUMN image_reads_per_day int NOT NULL DEFAULT 50 CHECK (image_reads_per_day BETWEEN 0 AND 1000);
