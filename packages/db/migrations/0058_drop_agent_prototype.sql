-- 0058_drop_agent_prototype: removes what the deleted agent prototype left behind (owner's yes, 19 Nov 2026, after checking row counts).
--
-- Dropped: agent_case, agent_decision, company_setting.agent_prototype, and channel_message.decision_id (it pointed at agent_decision).
-- Row counts before dropping, in every database this project has used: marsa 0 / 0, marsa_test 0 / 0 (agent_case / agent_decision),
-- channel_message 0 rows everywhere; the doc-handler databases are at migration 0025 and never had these tables. Nothing was lost.
-- Kept: person_channel, channel_registry, channel_link_token, channel_message, chat_intake (the Channels layer builds on them).
-- scheduled_action has no per-kind constraint, so there was no agent-only kind to narrow.
-- Rollback: packages/db/rollback/0058_drop_agent_prototype.down.sql recreates the tables empty.
ALTER TABLE channel_message DROP COLUMN decision_id;
DROP TABLE agent_decision;
DROP TABLE agent_case;
ALTER TABLE company_setting DROP COLUMN agent_prototype;
