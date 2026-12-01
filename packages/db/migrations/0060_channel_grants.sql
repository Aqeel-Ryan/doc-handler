-- 0060_channel_grants: the Channels layer re-binds a chat address (a person changes phone; a phone changes hands) by replacing the old row,
-- so the app role may delete from person_channel and channel_registry. Messages are not touched by this: channel_message keeps its own
-- rows (a message whose person_channel goes is removed by the existing cascade only when a person is purged).
-- Rollback: packages/db/rollback/0060_channel_grants.down.sql.
GRANT DELETE ON person_channel, channel_registry TO marsa_app;
