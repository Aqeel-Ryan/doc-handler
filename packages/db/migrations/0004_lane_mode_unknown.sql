-- 0004: a lane's mode may be unknown. A mail that does not say how the cargo moves must not be forced into one of the five modes
-- ("nothing is guessed"): the RFQ asks the customer, and a person sets the mode.
ALTER TABLE rfq_lane ALTER COLUMN mode DROP NOT NULL;
