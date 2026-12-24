-- A trace is evidence, so what's written stays written. New tables give app_user
-- every privilege (see 0000), and row-level security can't limit columns.
REVOKE UPDATE, DELETE ON agent_conversations, agent_runs, agent_steps FROM app_user;--> statement-breakpoint
-- How a run ended is only known later. The agent_runs_end_own policy allows this
-- once, by the customer the run was for.
GRANT UPDATE (status, error, ended_at) ON agent_runs TO app_user;
