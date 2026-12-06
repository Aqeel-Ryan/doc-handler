-- 0055: code lists as tables, with foreign keys (data audit item 3; decision 47: structured, joinable data).
-- Each list is written ONCE in code (packages/db/src/code-lists.ts); the INSERTs below were generated from it by tools/scripts/gen-code-list-sql.ts and packages/db/test/code-lists.db.test.ts fails when a table and its list differ.
-- Lists: ref_country (ISO 3166-1 alpha-2), ref_mode, ref_incoterm, ref_unit (ONE vocabulary for what a price is per; the three older ones (partner quote unit, rate-line basis, surcharge and tariff basis) are subsets and keep working; `maps_to` says
-- that lump_sum reads as per_shipment), ref_equipment (the product's key, with the ISO 6346 size-type code), ref_charge_type, ref_mail_intent.
-- Foreign keys are added NOT VALID (new and changed rows are checked at once), then validated; a table whose old rows do not conform stays NOT VALID and still checks every new row (the migration never fails on old data).
-- 'UK' is read as 'GB' first (the one common slip). Nothing is dropped; every old CHECK stays.
-- Not done (see docs/records/REVIEW-LATER.md): partner_route and rfq_party countries (existing tests and the sanctions check use codes outside ISO such as ZZ on purpose), inbound_ledger.intent (open-ended by design), rate_line and rate_surcharge equipment_key and rate_surcharge countries (written by sheet imports with free words), blocked_countries (an array).
CREATE TABLE ref_country (code char(2) PRIMARY KEY, name text NOT NULL);
INSERT INTO ref_country (code, name) VALUES
  ('AD', 'Andorra'),
  ('AE', 'United Arab Emirates'),
  ('AF', 'Afghanistan'),
  ('AG', 'Antigua and Barbuda'),
  ('AI', 'Anguilla'),
  ('AL', 'Albania'),
  ('AM', 'Armenia'),
  ('AO', 'Angola'),
  ('AQ', 'Antarctica'),
  ('AR', 'Argentina'),
  ('AS', 'American Samoa'),
  ('AT', 'Austria'),
  ('AU', 'Australia'),
  ('AW', 'Aruba'),
  ('AX', 'Aland Islands'),
  ('AZ', 'Azerbaijan'),
  ('BA', 'Bosnia and Herzegovina'),
  ('BB', 'Barbados'),
  ('BD', 'Bangladesh'),
  ('BE', 'Belgium'),
  ('BF', 'Burkina Faso'),
  ('BG', 'Bulgaria'),
  ('BH', 'Bahrain'),
  ('BI', 'Burundi'),
  ('BJ', 'Benin'),
  ('BL', 'Saint Barthelemy'),
  ('BM', 'Bermuda'),
  ('BN', 'Brunei'),
  ('BO', 'Bolivia'),
  ('BQ', 'Bonaire Sint Eustatius and Saba'),
  ('BR', 'Brazil'),
  ('BS', 'Bahamas'),
  ('BT', 'Bhutan'),
  ('BV', 'Bouvet Island'),
  ('BW', 'Botswana'),
  ('BY', 'Belarus'),
  ('BZ', 'Belize'),
  ('CA', 'Canada'),
  ('CC', 'Cocos Islands'),
  ('CD', 'Congo (Democratic Republic)'),
  ('CF', 'Central African Republic'),
  ('CG', 'Congo'),
  ('CH', 'Switzerland'),
  ('CI', 'Cote d''Ivoire'),
  ('CK', 'Cook Islands'),
  ('CL', 'Chile'),
  ('CM', 'Cameroon'),
  ('CN', 'China'),
  ('CO', 'Colombia'),
  ('CR', 'Costa Rica'),
  ('CU', 'Cuba'),
  ('CV', 'Cabo Verde'),
  ('CW', 'Curacao'),
  ('CX', 'Christmas Island'),
  ('CY', 'Cyprus'),
  ('CZ', 'Czechia'),
  ('DE', 'Germany'),
  ('DJ', 'Djibouti'),
  ('DK', 'Denmark'),
  ('DM', 'Dominica'),
  ('DO', 'Dominican Republic'),
  ('DZ', 'Algeria'),
  ('EC', 'Ecuador'),
  ('EE', 'Estonia'),
  ('EG', 'Egypt'),
  ('EH', 'Western Sahara'),
  ('ER', 'Eritrea'),
  ('ES', 'Spain'),
  ('ET', 'Ethiopia'),
  ('FI', 'Finland'),
  ('FJ', 'Fiji'),
  ('FK', 'Falkland Islands'),
  ('FM', 'Micronesia'),
  ('FO', 'Faroe Islands'),
  ('FR', 'France'),
  ('GA', 'Gabon'),
  ('GB', 'United Kingdom'),
  ('GD', 'Grenada'),
  ('GE', 'Georgia'),
  ('GF', 'French Guiana'),
  ('GG', 'Guernsey'),
  ('GH', 'Ghana'),
  ('GI', 'Gibraltar'),
  ('GL', 'Greenland'),
  ('GM', 'Gambia'),
  ('GN', 'Guinea'),
  ('GP', 'Guadeloupe'),
  ('GQ', 'Equatorial Guinea'),
  ('GR', 'Greece'),
  ('GS', 'South Georgia and the South Sandwich Islands'),
  ('GT', 'Guatemala'),
  ('GU', 'Guam'),
  ('GW', 'Guinea-Bissau'),
  ('GY', 'Guyana'),
  ('HK', 'Hong Kong'),
  ('HM', 'Heard Island and McDonald Islands'),
  ('HN', 'Honduras'),
  ('HR', 'Croatia'),
  ('HT', 'Haiti'),
  ('HU', 'Hungary'),
  ('ID', 'Indonesia'),
  ('IE', 'Ireland'),
  ('IL', 'Israel'),
  ('IM', 'Isle of Man'),
  ('IN', 'India'),
  ('IO', 'British Indian Ocean Territory'),
  ('IQ', 'Iraq'),
  ('IR', 'Iran'),
  ('IS', 'Iceland'),
  ('IT', 'Italy'),
  ('JE', 'Jersey'),
  ('JM', 'Jamaica'),
  ('JO', 'Jordan'),
  ('JP', 'Japan'),
  ('KE', 'Kenya'),
  ('KG', 'Kyrgyzstan'),
  ('KH', 'Cambodia'),
  ('KI', 'Kiribati'),
  ('KM', 'Comoros'),
  ('KN', 'Saint Kitts and Nevis'),
  ('KP', 'North Korea'),
  ('KR', 'South Korea'),
  ('KW', 'Kuwait'),
  ('KY', 'Cayman Islands'),
  ('KZ', 'Kazakhstan'),
  ('LA', 'Laos'),
  ('LB', 'Lebanon'),
  ('LC', 'Saint Lucia'),
  ('LI', 'Liechtenstein'),
  ('LK', 'Sri Lanka'),
  ('LR', 'Liberia'),
  ('LS', 'Lesotho'),
  ('LT', 'Lithuania'),
  ('LU', 'Luxembourg'),
  ('LV', 'Latvia'),
  ('LY', 'Libya'),
  ('MA', 'Morocco'),
  ('MC', 'Monaco'),
  ('MD', 'Moldova'),
  ('ME', 'Montenegro'),
  ('MF', 'Saint Martin (French part)'),
  ('MG', 'Madagascar'),
  ('MH', 'Marshall Islands'),
  ('MK', 'North Macedonia'),
  ('ML', 'Mali'),
  ('MM', 'Myanmar'),
  ('MN', 'Mongolia'),
  ('MO', 'Macao'),
  ('MP', 'Northern Mariana Islands'),
  ('MQ', 'Martinique'),
  ('MR', 'Mauritania'),
  ('MS', 'Montserrat'),
  ('MT', 'Malta'),
  ('MU', 'Mauritius'),
  ('MV', 'Maldives'),
  ('MW', 'Malawi'),
  ('MX', 'Mexico'),
  ('MY', 'Malaysia'),
  ('MZ', 'Mozambique'),
  ('NA', 'Namibia'),
  ('NC', 'New Caledonia'),
  ('NE', 'Niger'),
  ('NF', 'Norfolk Island'),
  ('NG', 'Nigeria'),
  ('NI', 'Nicaragua'),
  ('NL', 'Netherlands'),
  ('NO', 'Norway'),
  ('NP', 'Nepal'),
  ('NR', 'Nauru'),
  ('NU', 'Niue'),
  ('NZ', 'New Zealand'),
  ('OM', 'Oman'),
  ('PA', 'Panama'),
  ('PE', 'Peru'),
  ('PF', 'French Polynesia'),
  ('PG', 'Papua New Guinea'),
  ('PH', 'Philippines'),
  ('PK', 'Pakistan'),
  ('PL', 'Poland'),
  ('PM', 'Saint Pierre and Miquelon'),
  ('PN', 'Pitcairn'),
  ('PR', 'Puerto Rico'),
  ('PS', 'Palestine'),
  ('PT', 'Portugal'),
  ('PW', 'Palau'),
  ('PY', 'Paraguay'),
  ('QA', 'Qatar'),
  ('RE', 'Reunion'),
  ('RO', 'Romania'),
  ('RS', 'Serbia'),
  ('RU', 'Russia'),
  ('RW', 'Rwanda'),
  ('SA', 'Saudi Arabia'),
  ('SB', 'Solomon Islands'),
  ('SC', 'Seychelles'),
  ('SD', 'Sudan'),
  ('SE', 'Sweden'),
  ('SG', 'Singapore'),
  ('SH', 'Saint Helena'),
  ('SI', 'Slovenia'),
  ('SJ', 'Svalbard and Jan Mayen'),
  ('SK', 'Slovakia'),
  ('SL', 'Sierra Leone'),
  ('SM', 'San Marino'),
  ('SN', 'Senegal'),
  ('SO', 'Somalia'),
  ('SR', 'Suriname'),
  ('SS', 'South Sudan'),
  ('ST', 'Sao Tome and Principe'),
  ('SV', 'El Salvador'),
  ('SX', 'Sint Maarten (Dutch part)'),
  ('SY', 'Syria'),
  ('SZ', 'Eswatini'),
  ('TC', 'Turks and Caicos Islands'),
  ('TD', 'Chad'),
  ('TF', 'French Southern Territories'),
  ('TG', 'Togo'),
  ('TH', 'Thailand'),
  ('TJ', 'Tajikistan'),
  ('TK', 'Tokelau'),
  ('TL', 'Timor-Leste'),
  ('TM', 'Turkmenistan'),
  ('TN', 'Tunisia'),
  ('TO', 'Tonga'),
  ('TR', 'Turkiye'),
  ('TT', 'Trinidad and Tobago'),
  ('TV', 'Tuvalu'),
  ('TW', 'Taiwan'),
  ('TZ', 'Tanzania'),
  ('UA', 'Ukraine'),
  ('UG', 'Uganda'),
  ('UM', 'United States Minor Outlying Islands'),
  ('US', 'United States'),
  ('UY', 'Uruguay'),
  ('UZ', 'Uzbekistan'),
  ('VA', 'Holy See'),
  ('VC', 'Saint Vincent and the Grenadines'),
  ('VE', 'Venezuela'),
  ('VG', 'British Virgin Islands'),
  ('VI', 'United States Virgin Islands'),
  ('VN', 'Vietnam'),
  ('VU', 'Vanuatu'),
  ('WF', 'Wallis and Futuna'),
  ('WS', 'Samoa'),
  ('XK', 'Kosovo'),
  ('YE', 'Yemen'),
  ('YT', 'Mayotte'),
  ('ZA', 'South Africa'),
  ('ZM', 'Zambia'),
  ('ZW', 'Zimbabwe');
CREATE TABLE ref_mode (code text PRIMARY KEY, label text NOT NULL, sort smallint NOT NULL);
INSERT INTO ref_mode (code, label, sort) VALUES
  ('FCL', 'Full container load', 1),
  ('LCL', 'Part container (consolidated)', 2),
  ('AIR', 'Air freight', 3),
  ('FTL', 'Full truck load', 4),
  ('LTL', 'Part truck load', 5);
CREATE TABLE ref_incoterm (code text PRIMARY KEY, label text NOT NULL, sort smallint NOT NULL);
INSERT INTO ref_incoterm (code, label, sort) VALUES
  ('EXW', 'Ex Works', 1),
  ('FCA', 'Free Carrier', 2),
  ('FAS', 'Free Alongside Ship', 3),
  ('FOB', 'Free On Board', 4),
  ('CFR', 'Cost and Freight', 5),
  ('CIF', 'Cost, Insurance and Freight', 6),
  ('CPT', 'Carriage Paid To', 7),
  ('CIP', 'Carriage and Insurance Paid To', 8),
  ('DAP', 'Delivered At Place', 9),
  ('DPU', 'Delivered At Place Unloaded', 10),
  ('DDP', 'Delivered Duty Paid', 11);
CREATE TABLE ref_unit (
  code    text PRIMARY KEY,
  label   text NOT NULL,
  maps_to text REFERENCES ref_unit (code) DEFERRABLE INITIALLY DEFERRED,   -- another code that means the same (lump_sum reads as per_shipment)
  aliases text[] NOT NULL DEFAULT '{}',                                    -- other spellings the readers use (flat)
  sort    smallint NOT NULL
);
INSERT INTO ref_unit (code, label, maps_to, aliases, sort) VALUES
  ('per_container', 'Per container', NULL, '{}'::text[], 1),
  ('per_cbm', 'Per cubic metre (or revenue ton)', NULL, '{}'::text[], 2),
  ('per_kg', 'Per kilogram', NULL, '{}'::text[], 3),
  ('per_truck', 'Per truck', NULL, '{}'::text[], 4),
  ('per_pallet', 'Per pallet', NULL, '{}'::text[], 5),
  ('per_shipment', 'Per shipment', NULL, ARRAY['flat']::text[], 6),
  ('per_awb', 'Per air waybill', NULL, '{}'::text[], 7),
  ('per_bl', 'Per bill of lading', NULL, '{}'::text[], 8),
  ('percent_of_freight', 'Percent of the freight', NULL, '{}'::text[], 9),
  ('lump_sum', 'Lump sum (one amount for the job)', 'per_shipment', '{}'::text[], 10);
CREATE TABLE ref_equipment (
  code     text PRIMARY KEY,                                               -- the product's key (20GP, 40GP, 40HC ...)
  iso_code text NOT NULL UNIQUE,                                           -- ISO 6346 size-type code
  label    text NOT NULL,
  mode     text NOT NULL REFERENCES ref_mode (code),
  in_use   boolean NOT NULL,                                               -- true when the product reads, prices and quotes it today
  sort     smallint NOT NULL
);
INSERT INTO ref_equipment (code, iso_code, label, mode, in_use, sort) VALUES
  ('20GP', '22G1', '20 ft general purpose', 'FCL', true, 1),
  ('40GP', '42G1', '40 ft general purpose', 'FCL', true, 2),
  ('40HC', '45G1', '40 ft high cube', 'FCL', true, 3),
  ('20RF', '22R1', '20 ft refrigerated', 'FCL', false, 4),
  ('40RF', '45R1', '40 ft high cube refrigerated', 'FCL', false, 5),
  ('20OT', '22U1', '20 ft open top', 'FCL', false, 6),
  ('40OT', '42U1', '40 ft open top', 'FCL', false, 7),
  ('20FR', '22P1', '20 ft flat rack', 'FCL', false, 8),
  ('40FR', '42P1', '40 ft flat rack', 'FCL', false, 9);
CREATE TABLE ref_charge_type (code text PRIMARY KEY, section text NOT NULL CHECK (section IN ('freight', 'origin', 'destination', 'other')), label text NOT NULL, sort smallint NOT NULL);
INSERT INTO ref_charge_type (code, section, label, sort) VALUES
  ('ocean_freight', 'freight', 'Ocean freight', 1),
  ('air_freight', 'freight', 'Air freight', 2),
  ('all_in_freight', 'freight', 'All-in freight', 3),
  ('freight', 'freight', 'Freight (unspecified)', 4),
  ('baf', 'freight', 'Bunker adjustment (BAF, bunker)', 5),
  ('caf', 'freight', 'Currency adjustment (CAF)', 6),
  ('lss', 'freight', 'Low sulphur surcharge', 7),
  ('peak_season', 'freight', 'Peak season surcharge', 8),
  ('gri', 'freight', 'General rate increase', 9),
  ('ebs', 'freight', 'Emergency bunker surcharge', 10),
  ('thc', 'origin', 'Terminal handling (THC)', 11),
  ('doc_fee', 'origin', 'Documentation fee (B/L fee)', 12),
  ('seal', 'origin', 'Seal fee', 13),
  ('vgm', 'origin', 'VGM fee', 14),
  ('cfs', 'origin', 'Container freight station (CFS)', 15),
  ('customs_clearance', 'origin', 'Customs clearance', 16),
  ('security_filing', 'origin', 'Security filing (AMS, ENS, ISPS)', 17),
  ('delivery_order', 'destination', 'Delivery order (D/O)', 18),
  ('handling', 'destination', 'Handling', 19),
  ('wharfage', 'destination', 'Wharfage', 20),
  ('gate_fee', 'destination', 'Gate fee', 21),
  ('other', 'other', 'Another charge', 22);
CREATE TABLE ref_mail_intent (code text PRIMARY KEY, label text NOT NULL, sort smallint NOT NULL);
INSERT INTO ref_mail_intent (code, label, sort) VALUES
  ('linked', 'Mail on an RFQ, nothing more', 1),
  ('partner_reply', 'A partner replied', 2),
  ('partner_reply_unverified', 'A partner reply from an unverified sender', 3),
  ('customer_mail_unverified', 'A customer mail from an unverified sender', 4),
  ('customer_answer_confirmed', 'The customer answered the questions asked', 5),
  ('customer_answer_early', 'The customer wrote before a quotation was sent', 6),
  ('customer_accept', 'The customer accepted the quotation', 7),
  ('customer_reject', 'The customer rejected the quotation', 8),
  ('customer_question', 'The customer asked a question', 9),
  ('customer_conditional', 'The customer accepted on a condition', 10),
  ('customer_counter', 'The customer countered or complained', 11),
  ('customer_change', 'The customer changed the request', 12),
  ('customer_cancel', 'The customer asked to cancel', 13),
  ('customer_other', 'Another customer answer', 14);
GRANT SELECT ON ref_country, ref_mode, ref_incoterm, ref_unit, ref_equipment, ref_charge_type, ref_mail_intent TO spot_app;

-- The full ISO 4217 active list: the codes the first seed did not have are added here, so a real currency is never "unknown" to the keys below (ON CONFLICT: nothing existing is changed).
INSERT INTO ref_currency (code, name, minor_units) VALUES
  ('ANG', 'Netherlands Antillean guilder', 2),
  ('AOA', 'Angolan kwanza', 2),
  ('AWG', 'Aruban florin', 2),
  ('BBD', 'Barbados dollar', 2),
  ('BIF', 'Burundi franc', 0),
  ('BMD', 'Bermudian dollar', 2),
  ('BND', 'Brunei dollar', 2),
  ('BOB', 'Boliviano', 2),
  ('BSD', 'Bahamian dollar', 2),
  ('BTN', 'Bhutanese ngultrum', 2),
  ('BZD', 'Belize dollar', 2),
  ('CDF', 'Congolese franc', 2),
  ('CRC', 'Costa Rican colon', 2),
  ('CUP', 'Cuban peso', 2),
  ('CVE', 'Cabo Verde escudo', 2),
  ('DJF', 'Djibouti franc', 0),
  ('DOP', 'Dominican peso', 2),
  ('ERN', 'Eritrean nakfa', 2),
  ('FJD', 'Fiji dollar', 2),
  ('FKP', 'Falkland Islands pound', 2),
  ('GIP', 'Gibraltar pound', 2),
  ('GMD', 'Gambian dalasi', 2),
  ('GNF', 'Guinean franc', 0),
  ('GTQ', 'Guatemalan quetzal', 2),
  ('GYD', 'Guyana dollar', 2),
  ('HNL', 'Honduran lempira', 2),
  ('HTG', 'Haitian gourde', 2),
  ('JMD', 'Jamaican dollar', 2),
  ('KMF', 'Comorian franc', 0),
  ('KPW', 'North Korean won', 2),
  ('KYD', 'Cayman Islands dollar', 2),
  ('LAK', 'Lao kip', 2),
  ('LRD', 'Liberian dollar', 2),
  ('LSL', 'Lesotho loti', 2),
  ('MDL', 'Moldovan leu', 2),
  ('MGA', 'Malagasy ariary', 2),
  ('MKD', 'Macedonian denar', 2),
  ('MNT', 'Mongolian togrog', 2),
  ('MOP', 'Macanese pataca', 2),
  ('MRU', 'Mauritanian ouguiya', 2),
  ('MVR', 'Maldivian rufiyaa', 2),
  ('MWK', 'Malawian kwacha', 2),
  ('MZN', 'Mozambican metical', 2),
  ('NAD', 'Namibia dollar', 2),
  ('NIO', 'Nicaraguan cordoba', 2),
  ('PAB', 'Panamanian balboa', 2),
  ('PGK', 'Papua New Guinean kina', 2),
  ('PYG', 'Paraguayan guarani', 0),
  ('RWF', 'Rwandan franc', 0),
  ('SBD', 'Solomon Islands dollar', 2),
  ('SCR', 'Seychelles rupee', 2),
  ('SHP', 'Saint Helena pound', 2),
  ('SLE', 'Sierra Leonean leone', 2),
  ('SOS', 'Somali shilling', 2),
  ('SRD', 'Surinamese dollar', 2),
  ('SSP', 'South Sudanese pound', 2),
  ('STN', 'Sao Tome and Principe dobra', 2),
  ('SVC', 'Salvadoran colon', 2),
  ('SZL', 'Swazi lilangeni', 2),
  ('TJS', 'Tajik somoni', 2),
  ('TMT', 'Turkmen manat', 2),
  ('TOP', 'Tongan paanga', 2),
  ('TTD', 'Trinidad and Tobago dollar', 2),
  ('VES', 'Venezuelan bolivar', 2),
  ('VUV', 'Vanuatu vatu', 0),
  ('WST', 'Samoan tala', 2),
  ('XAF', 'CFA franc BEAC', 0),
  ('XCD', 'East Caribbean dollar', 2),
  ('XOF', 'CFA franc BCEAO', 0),
  ('XPF', 'CFP franc', 0),
  ('ZWL', 'Zimbabwe dollar', 2)
ON CONFLICT (code) DO NOTHING;

-- 'UK' -> 'GB' (company by company), then the foreign keys
DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE company SET country = 'GB' WHERE country = 'UK';
    UPDATE customer SET country = 'GB' WHERE country = 'UK';
    UPDATE freight_partner SET country = 'GB' WHERE country = 'UK';
    UPDATE assignment_rule SET origin_country = 'GB' WHERE origin_country = 'UK';
    UPDATE assignment_rule SET dest_country = 'GB' WHERE dest_country = 'UK';
    UPDATE margin_rule SET origin_country = 'GB' WHERE origin_country = 'UK';
    UPDATE margin_rule SET dest_country = 'GB' WHERE dest_country = 'UK';
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- (table, column, referenced table, referenced column) of every key; each is added NOT VALID (every new and changed row is checked at once). Whether the OLD rows conform is checked company by company here,
-- because a plain VALIDATE only sees the rows of the company that is set (row-level security) and would say "valid" over another company's bad row. A table with no bad row anywhere is validated; otherwise it is left NOT VALID.
CREATE FUNCTION pg_temp.add_list_fk(tbl text, col text, ref text, refcol text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE cname text := tbl || '_' || col || '_list_fk'; t uuid; n bigint; bad boolean := false;
BEGIN
  EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I (%I) NOT VALID', tbl, cname, col, ref, refcol);
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    EXECUTE format('SELECT count(*) FROM %I x WHERE x.%I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM %I r WHERE r.%I = x.%I)', tbl, col, ref, refcol, col) INTO n;
    IF n > 0 THEN bad := true; EXIT; END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  IF bad THEN RAISE NOTICE '% left NOT VALID: some old rows are not on the list', cname;
  ELSE EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', tbl, cname);
  END IF;
END $f$;
SELECT pg_temp.add_list_fk(x.t, x.c, x.r, 'code') FROM (VALUES
  ('company', 'country', 'ref_country'), ('customer', 'country', 'ref_country'), ('freight_partner', 'country', 'ref_country'),
  ('assignment_rule', 'origin_country', 'ref_country'), ('assignment_rule', 'dest_country', 'ref_country'), ('margin_rule', 'origin_country', 'ref_country'), ('margin_rule', 'dest_country', 'ref_country'),
  ('rfq_lane', 'mode', 'ref_mode'), ('assignment_rule', 'mode', 'ref_mode'), ('partner_route', 'mode', 'ref_mode'), ('margin_rule', 'mode', 'ref_mode'), ('destination_tariff', 'mode', 'ref_mode'), ('rate_sheet', 'mode', 'ref_mode'),
  ('rfq', 'incoterm', 'ref_incoterm'), ('quote_option', 'incoterm', 'ref_incoterm'),
  ('partner_quote', 'unit', 'ref_unit'), ('rate_line', 'basis', 'ref_unit'), ('rate_surcharge', 'basis', 'ref_unit'), ('destination_tariff', 'basis', 'ref_unit'),
  ('destination_tariff', 'equipment_key', 'ref_equipment'),
  ('partner_quote', 'currency', 'ref_currency'), ('quote_option', 'currency', 'ref_currency'), ('customer_quote', 'currency', 'ref_currency'), ('rate_sheet', 'currency', 'ref_currency'),
  ('rate_surcharge', 'currency', 'ref_currency'), ('destination_tariff', 'currency', 'ref_currency'), ('customer', 'credit_currency', 'ref_currency'), ('company_setting', 'quote_currency', 'ref_currency'), ('llm_usage', 'currency', 'ref_currency')
) AS x(t, c, r);
-- the ref_currency primary key is char(3); the columns above are char(3) too

-- A place a quote goes through: the text a partner wrote stays in via_port; where it is a UN/LOCODE the code is also in via_locode (a trigger keeps it, so no writer has to change).
ALTER TABLE partner_quote ADD COLUMN via_locode text REFERENCES ref_unlocode (code);
ALTER TABLE quote_option ADD COLUMN via_locode text REFERENCES ref_unlocode (code);
ALTER TABLE rate_line ADD COLUMN via_locode text REFERENCES ref_unlocode (code);
CREATE FUNCTION via_locode_from_port() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.via_locode := (SELECT u.code FROM ref_unlocode u WHERE u.code = upper(btrim(NEW.via_port)));
  RETURN NEW;
END $$;
CREATE TRIGGER partner_quote_via_locode BEFORE INSERT OR UPDATE OF via_port ON partner_quote FOR EACH ROW EXECUTE FUNCTION via_locode_from_port();
CREATE TRIGGER quote_option_via_locode BEFORE INSERT OR UPDATE OF via_port ON quote_option FOR EACH ROW EXECUTE FUNCTION via_locode_from_port();
CREATE TRIGGER rate_line_via_locode BEFORE INSERT OR UPDATE OF via_port ON rate_line FOR EACH ROW EXECUTE FUNCTION via_locode_from_port();
DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE partner_quote SET via_locode = (SELECT u.code FROM ref_unlocode u WHERE u.code = upper(btrim(via_port))) WHERE via_port IS NOT NULL;
    UPDATE quote_option SET via_locode = (SELECT u.code FROM ref_unlocode u WHERE u.code = upper(btrim(via_port))) WHERE via_port IS NOT NULL;
    UPDATE rate_line SET via_locode = (SELECT u.code FROM ref_unlocode u WHERE u.code = upper(btrim(via_port))) WHERE via_port IS NOT NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
