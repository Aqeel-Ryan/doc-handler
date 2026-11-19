-- Rolls back 0068_bookings. Everything it made is dropped (bookings, clients, push logs, counters): this loses that data, so it is only for a database
-- where the Bookings module was never used.
DROP FUNCTION app_next_reference(text, integer);
DROP TABLE tms_push;
DROP TABLE tms_config;
DROP TABLE booking_event;
DROP TABLE booking_line;
DROP TABLE booking;
DROP FUNCTION app_booking_visible(uuid, uuid);
DROP TABLE reference_counter;
DROP TABLE client_alias;
DROP TABLE client;
