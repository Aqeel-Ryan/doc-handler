-- Round 8 (sanctions): the parties named on a shipment. An RFQ may state a consignee, a shipper and a notify party; all three are optional.
--   source 'mail'   read by RULES from the new text of the mail, only when the mail stated it and the name appears in the mail; only the NAME is kept (never the line it came from)
--   source 'person' typed or changed by a person on the RFQ page (an edit always sets this)
--   country         the party's country as two letters, only when a person gave it; it is checked against the company's blocked-country list
--   address_text    a short address note a person typed (never read from mail)
-- Every party name is screened with the RFQ (packages/sanctions), and an edit screens it again.
CREATE TABLE rfq_party (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  rfq_id        uuid NOT NULL,
  role          text NOT NULL CHECK (role IN ('consignee', 'shipper', 'notify')),
  name          text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  country       char(2) CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  address_text  text CHECK (address_text IS NULL OR char_length(address_text) <= 300),
  source        text NOT NULL CHECK (source IN ('mail', 'person')),
  read_by       text,
  created_by    text NOT NULL,
  updated_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (rfq_id, role),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('rfq_party');
GRANT SELECT, INSERT, UPDATE, DELETE ON rfq_party TO spot_app;
