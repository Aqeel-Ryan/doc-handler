-- 0060: cargo fit (DECISIONS 49; round 1.5 of batch 1). What the customer STATED about the pieces: size, weight of a piece, stackable, dangerous goods (UN number and class), temperature.
-- One jsonb object on the RFQ, keyed by the fact (piece_size, piece_weight, stackable, dangerous_goods, temperature); each entry holds value, unit, the customer's sentence that says it (at most 300 characters) and
-- how it was read ('read_by_rules', or a person's 'typed' / 'confirmed_by_person'). A fact the customer did not state is absent: nothing is guessed. The source of each is also one row in rfq_field_source (decision 47).
-- The shape is checked by the code (packages/kernel/src/cargo.ts, cleanCargoFacts); the database holds the object type and a size cap.
ALTER TABLE rfq ADD COLUMN cargo_facts jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(cargo_facts) = 'object' AND pg_column_size(cargo_facts) <= 6000);

-- the data dictionary (decision 47): a comment on every new table and column
COMMENT ON COLUMN rfq.cargo_facts IS 'What the customer stated about the pieces: size, weight of a piece, stackable, dangerous goods, temperature; each with its unit, the customer''s sentence (at most 300 characters) and how it was read. [mail text]';
