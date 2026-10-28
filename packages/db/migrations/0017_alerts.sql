-- 0017: the in-app notices become Alerts (a general per-person list; only deletion alerts exist for now).
-- "dismissed" becomes "read": read state is stored per person on the server.
ALTER TABLE user_notice RENAME TO user_alert;
ALTER TABLE user_alert RENAME COLUMN dismissed_at TO read_at;
ALTER INDEX user_notice_open RENAME TO user_alert_unread;
