-- Round 7, part B: a quote and a partner request know which lanes they are about.
--   partner_quote.lane_ids   the lane(s) the quote prices, in lane order: one id for a one-lane quote, both for a THROUGH quote. Null = the RFQ's only lane (one-lane RFQ) or not yet assigned.
--   partner_quote.needs_lane true when a reply to a TWO-LANE request was read and a person must still say which lane(s) it prices; such a quote stays out of comparison until then.
--   rfq_message.lane_ids     the lanes a partner request asks about (both lanes on one request when the partner covers both).
ALTER TABLE partner_quote ADD COLUMN lane_ids uuid[] CHECK (lane_ids IS NULL OR cardinality(lane_ids) >= 1);
ALTER TABLE partner_quote ADD COLUMN needs_lane boolean NOT NULL DEFAULT false;
UPDATE partner_quote SET lane_ids = ARRAY[lane_id] WHERE lane_id IS NOT NULL;
CREATE INDEX partner_quote_lanes_idx ON partner_quote USING gin (lane_ids) WHERE lane_ids IS NOT NULL;
CREATE INDEX partner_quote_needs_lane_idx ON partner_quote (tenant_id, rfq_id) WHERE needs_lane;

ALTER TABLE rfq_message ADD COLUMN lane_ids uuid[] CHECK (lane_ids IS NULL OR cardinality(lane_ids) >= 1);
UPDATE rfq_message SET lane_ids = ARRAY[lane_id] WHERE lane_id IS NOT NULL AND kind IN ('partner_request', 'partner_reminder', 'partner_followup');
CREATE INDEX rfq_message_lanes_idx ON rfq_message USING gin (lane_ids) WHERE lane_ids IS NOT NULL;
