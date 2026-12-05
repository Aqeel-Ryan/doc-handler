-- 0044: each coordinator's own email footer (step 3c part 2; DECISIONS 36). One row per person: only that person reads or changes it (the API checks it is THEIR row and answers 404 to
-- everyone else, the Admin, the Owner and a manager included; none of them has a footer page). The Owner's company templates for email wording are unchanged and separate.
--   mode 'lines'   text_lines (name, role, phone, company name and details): at most 12 lines of 200 characters, shown as escaped text, one line each
--   mode 'html'    html_clean: an HTML footer the person already uses (pasted or uploaded), cleaned by the mail HTML sanitiser (no script, form, frame, remote image, tracking link or pixel), at most 20 KB
--   logo_*         a PNG or JPEG of at most 150 KB and 600 x 200 pixels in the private object store under the person (never a public URL); sent INSIDE the mail as a cid picture
--   version        starts at 1 and goes up on EVERY change: a draft made with an older version is told to be read again before it is sent
-- The app role may delete the row ("Remove my footer").
CREATE TABLE user_footer (
  tenant_id       uuid NOT NULL REFERENCES company (id),
  user_id         uuid NOT NULL,
  mode            text NOT NULL DEFAULT 'lines' CHECK (mode IN ('lines', 'html')),
  text_lines      text[] NOT NULL DEFAULT '{}' CHECK (cardinality(text_lines) <= 12 AND coalesce(char_length(array_to_string(text_lines, '')), 0) <= 2400),
  html_clean      text NOT NULL DEFAULT '' CHECK (char_length(html_clean) <= 20480),
  html_text       text NOT NULL DEFAULT '' CHECK (char_length(html_text) <= 20480),   -- the plain-text rendition of html_clean, made when it was cleaned
  logo_key        text CHECK (logo_key IS NULL OR char_length(logo_key) <= 300),
  logo_mime       text CHECK (logo_mime IS NULL OR logo_mime IN ('image/png', 'image/jpeg')),
  logo_bytes_len  integer CHECK (logo_bytes_len IS NULL OR logo_bytes_len BETWEEN 1 AND 153600),
  logo_width      integer CHECK (logo_width IS NULL OR logo_width BETWEEN 1 AND 600),
  logo_height     integer CHECK (logo_height IS NULL OR logo_height BETWEEN 1 AND 200),
  logo_sha256     char(64) CHECK (logo_sha256 IS NULL OR logo_sha256 ~ '^[0-9a-f]{64}$'),
  version         integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT user_footer_logo_whole CHECK ((logo_key IS NULL) = (logo_mime IS NULL) AND (logo_key IS NULL) = (logo_bytes_len IS NULL) AND (logo_key IS NULL) = (logo_width IS NULL)
    AND (logo_key IS NULL) = (logo_height IS NULL) AND (logo_key IS NULL) = (logo_sha256 IS NULL))
);
SELECT app_enable_tenant_rls('user_footer');
GRANT SELECT, INSERT, UPDATE, DELETE ON user_footer TO spot_app;
