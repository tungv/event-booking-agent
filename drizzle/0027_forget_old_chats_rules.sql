-- The policies in 0026 decide which chats are old. It can tell when something was
-- said and in which chat, but not what, by whom or in which store.
GRANT SELECT (conversation_id, saved_at), DELETE ON agent_messages TO app_scheduler;
