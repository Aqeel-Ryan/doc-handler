-- 0020: the review that finishes the job.
-- How a problem is being handled (decided in the review): ask the issuer to correct it (goes into the request message), or "we will fix it".
-- Accepting with a note and closing it already exist (finding state). One message may now name several problems; the first is
-- finding_id, the others are also_finding_ids, so every problem in it shows as waiting on the same reply.
-- Who the shipment's parties are: a contact per party role, saved on the shipment, so a request is addressed without asking again.
ALTER TABLE finding
  ADD COLUMN handling text CHECK (handling IN ('ask', 'internal')),
  ADD COLUMN handling_note text,
  ADD COLUMN handling_by text,
  ADD COLUMN handling_at timestamptz;
ALTER TABLE outbound_message ADD COLUMN also_finding_ids uuid[] NOT NULL DEFAULT '{}';

CREATE TABLE shipment_contact (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  shipment_id  uuid NOT NULL,
  party_role   text NOT NULL,
  name         text,
  email        text NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%_@_%'),
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shipment_id, party_role),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('shipment_contact');
SELECT app_enable_visibility('shipment_contact', 'app_shipment_visible(shipment_id)');
GRANT SELECT, INSERT, UPDATE, DELETE ON shipment_contact TO marsa_app;
