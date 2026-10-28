ALTER INDEX user_alert_unread RENAME TO user_notice_open;
ALTER TABLE user_alert RENAME COLUMN read_at TO dismissed_at;
ALTER TABLE user_alert RENAME TO user_notice;
