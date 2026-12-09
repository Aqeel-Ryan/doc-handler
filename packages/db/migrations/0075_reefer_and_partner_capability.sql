-- 0075: round 6.4, reefers and partner capability (decision 72; the owner's order of 9 Dec 2026).
--  * ref_equipment: the reefer (20RF, 40RF high cube), open top (20OT, 40OT) and flat rack (20FR, 40FR) rows were listed since 0055 as not in use; the product now reads, prices and quotes them: in_use = true.
--  * destination_tariff.equipment_key: its CHECK allowed only 20GP, 40GP and 40HC. The foreign key to ref_equipment (destination_tariff_equipment_key_list_fk) already holds the list, so the CHECK goes and the key may be any in-use code.
--  * ref_charge_type: three reefer charges (reefer_genset, reefer_plug_in, reefer_monitoring), in the freight section, before 'other' (which moves to the end).
--  * freight_partner.capabilities: what the partner can handle: {"reefer"|"dangerous_goods"|"oversized": {"mark": "yes"|"no", "source": "person"|"reply", "at": <instant>, "by": <actor>, "sentence": <the partner's own refusal, when source is a reply and mark is no>}}.
--    A capability not named is UNKNOWN (the default). Set by a person on the partner page or in the partner list of a request, and by the partner's own replies (a quote for such a request means yes; a clear refusal means no, with its sentence).
--    No new table: the partner's row already has row-level security. The mark only orders the partner list; it never hides a partner and never pre-selects one.

UPDATE ref_equipment SET in_use = true WHERE code IN ('20RF', '40RF', '20OT', '40OT', '20FR', '40FR');

ALTER TABLE destination_tariff DROP CONSTRAINT destination_tariff_equipment_key_check;

UPDATE ref_charge_type SET sort = 25 WHERE code = 'other';
INSERT INTO ref_charge_type (code, section, label, sort) VALUES
  ('reefer_genset', 'freight', 'Generator set (genset) for a reefer', 22),
  ('reefer_plug_in', 'freight', 'Reefer plug-in (power)', 23),
  ('reefer_monitoring', 'freight', 'Reefer monitoring', 24);

ALTER TABLE freight_partner ADD COLUMN capabilities jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(capabilities) = 'object' AND octet_length(capabilities::text) <= 4000);

COMMENT ON COLUMN freight_partner.capabilities IS 'What the partner can handle (reefer, dangerous goods, oversized): yes or no, who or what set it, when, and for a no from a reply the partner''s own sentence (JSON). A capability not named is unknown. [mail text]';
