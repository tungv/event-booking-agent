CREATE TYPE "public"."agent_name" AS ENUM('support', 'event');--> statement-breakpoint
ALTER TABLE "agent_conversations" DROP CONSTRAINT "agent_conversations_chat";--> statement-breakpoint
ALTER TABLE "agent_conversations" ADD COLUMN "agent" "agent_name" DEFAULT 'support' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_conversations" ADD CONSTRAINT "agent_conversations_chat" UNIQUE("store_id","account_id","agent","chat_id");--> statement-breakpoint
ALTER POLICY "agent_conversations_start_own" ON "agent_conversations" TO app_user WITH CHECK (store_id = (select app.current_store_id()) and account_id = (select app.current_account_id()) and (agent = 'support' or (select app.is_staff())));