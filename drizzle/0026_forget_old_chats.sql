CREATE POLICY "agent_messages_scheduler_age" ON "agent_messages" AS PERMISSIVE FOR SELECT TO "app_scheduler" USING (true);--> statement-breakpoint
CREATE POLICY "agent_messages_scheduler_forget" ON "agent_messages" AS PERMISSIVE FOR DELETE TO "app_scheduler" USING (not exists (
  select 1 from agent_messages later
  where later.conversation_id = agent_messages.conversation_id
    and later.saved_at >= now() - interval '90 days'
));