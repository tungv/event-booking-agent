CREATE TYPE "public"."chat_role" AS ENUM('user', 'assistant');--> statement-breakpoint
CREATE TABLE "agent_messages" (
	"store_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"turn" integer NOT NULL,
	"role" "chat_role" NOT NULL,
	"content" json NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "agent_messages_conversation_id_turn_role_pk" PRIMARY KEY("conversation_id","turn","role")
);
--> statement-breakpoint
ALTER TABLE "agent_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD CONSTRAINT "agent_messages_conversation_fk" FOREIGN KEY ("store_id","conversation_id") REFERENCES "public"."agent_conversations"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "agent_messages_own" ON "agent_messages" AS PERMISSIVE FOR ALL TO "app_user" USING (store_id = (select app.current_store_id()) and exists (
  select 1 from agent_conversations c
  where c.id = conversation_id and c.account_id = (select app.current_account_id())
    and (c.agent = 'support' or (select app.is_staff()))
)) WITH CHECK (store_id = (select app.current_store_id()) and exists (
  select 1 from agent_conversations c
  where c.id = conversation_id and c.account_id = (select app.current_account_id())
    and (c.agent = 'support' or (select app.is_staff()))
));