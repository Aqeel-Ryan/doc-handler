-- 0079_quote_branding: additive. The company's look on a quotation PDF: a colour, the name in Arabic, a contact line, optional terms in both languages, and a small logo (PNG or JPEG, up to 200 KB).
-- MARSA writes no terms of its own: a company that wants any writes them here. Rollback: packages/db/rollback/0079_quote_branding.down.sql.
ALTER TABLE company_setting
  ADD COLUMN brand_color     text CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9A-Fa-f]{6}$'),
  ADD COLUMN brand_name_ar   text CHECK (brand_name_ar IS NULL OR length(brand_name_ar) <= 160),
  ADD COLUMN brand_contact   text CHECK (brand_contact IS NULL OR length(brand_contact) <= 300),
  ADD COLUMN quote_terms_en  text CHECK (quote_terms_en IS NULL OR length(quote_terms_en) <= 2000),
  ADD COLUMN quote_terms_ar  text CHECK (quote_terms_ar IS NULL OR length(quote_terms_ar) <= 2000),
  ADD COLUMN brand_logo      bytea CHECK (brand_logo IS NULL OR length(brand_logo) <= 204800),
  ADD COLUMN brand_logo_type text CHECK (brand_logo_type IS NULL OR brand_logo_type IN ('image/png', 'image/jpeg'));
GRANT UPDATE (brand_color, brand_name_ar, brand_contact, quote_terms_en, quote_terms_ar, brand_logo, brand_logo_type) ON company_setting TO marsa_app;
