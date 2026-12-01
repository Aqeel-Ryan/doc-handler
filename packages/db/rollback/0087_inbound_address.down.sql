-- Rolls back 0087: the inbound addresses are dropped (forwarding to them stops working).
DROP TABLE inbound_address;
