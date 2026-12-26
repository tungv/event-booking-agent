-- app_user gets every privilege on a new table (see 0000). An answer grows, but it
-- never moves to another chat or another place in it.
REVOKE UPDATE ON agent_messages FROM app_user;--> statement-breakpoint
GRANT UPDATE (content, saved_at) ON agent_messages TO app_user;
