-- 0078: the worker's sweep deletes used and expired password-reset links (round 7.2, review fix). No new column.
GRANT DELETE ON password_reset TO spot_app;
