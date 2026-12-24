CREATE TYPE "public"."agent_run_status" AS ENUM('running', 'answered', 'waiting', 'step_limit', 'token_limit', 'failed', 'left');--> statement-breakpoint
CREATE TYPE "public"."agent_step_kind" AS ENUM('customer', 'model', 'card', 'tool');--> statement-breakpoint
CREATE TYPE "public"."agent_step_status" AS ENUM('ok', 'refused', 'failed', 'unfinished');--> statement-breakpoint
CREATE TABLE "agent_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"chat_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_conversations_store_id_id" UNIQUE("store_id","id"),
	CONSTRAINT "agent_conversations_chat" UNIQUE("store_id","account_id","chat_id")
);
--> statement-breakpoint
ALTER TABLE "agent_conversations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"status" "agent_run_status" DEFAULT 'running' NOT NULL,
	"model" text NOT NULL,
	"release" text DEFAULT '' NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "agent_runs_store_id_id" UNIQUE("store_id","id")
);
--> statement-breakpoint
ALTER TABLE "agent_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agent_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" "agent_step_kind" NOT NULL,
	"status" "agent_step_status" DEFAULT 'ok' NOT NULL,
	"tool" text DEFAULT '' NOT NULL,
	"tool_call_id" text DEFAULT '' NOT NULL,
	"input" jsonb,
	"output" jsonb,
	"error" text DEFAULT '' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "agent_steps_run_position" UNIQUE("run_id","position")
);
--> statement-breakpoint
ALTER TABLE "agent_steps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_conversations" ADD CONSTRAINT "agent_conversations_account_fk" FOREIGN KEY ("store_id","account_id") REFERENCES "public"."store_accounts"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_conversation_fk" FOREIGN KEY ("store_id","conversation_id") REFERENCES "public"."agent_conversations"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_steps" ADD CONSTRAINT "agent_steps_run_fk" FOREIGN KEY ("store_id","run_id") REFERENCES "public"."agent_runs"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_runs_conversation" ON "agent_runs" USING btree ("store_id","conversation_id");--> statement-breakpoint
CREATE INDEX "agent_runs_started" ON "agent_runs" USING btree ("store_id","started_at");--> statement-breakpoint
CREATE POLICY "agent_conversations_read" ON "agent_conversations" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()) and (account_id = (select app.current_account_id()) or (select app.is_staff())));--> statement-breakpoint
CREATE POLICY "agent_conversations_start_own" ON "agent_conversations" AS PERMISSIVE FOR INSERT TO "app_user" WITH CHECK (store_id = (select app.current_store_id()) and account_id = (select app.current_account_id()));--> statement-breakpoint
CREATE POLICY "agent_runs_read" ON "agent_runs" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()) and exists (select 1 from agent_conversations c where c.id = conversation_id));--> statement-breakpoint
CREATE POLICY "agent_runs_start_own" ON "agent_runs" AS PERMISSIVE FOR INSERT TO "app_user" WITH CHECK (store_id = (select app.current_store_id()) and exists (
  select 1 from agent_conversations c
  where c.id = conversation_id and c.account_id = (select app.current_account_id())
));--> statement-breakpoint
CREATE POLICY "agent_runs_end_own" ON "agent_runs" AS PERMISSIVE FOR UPDATE TO "app_user" USING (store_id = (select app.current_store_id()) and status = 'running' and exists (
  select 1 from agent_conversations c
  where c.id = conversation_id and c.account_id = (select app.current_account_id())
)) WITH CHECK (store_id = (select app.current_store_id()) and exists (
  select 1 from agent_conversations c
  where c.id = conversation_id and c.account_id = (select app.current_account_id())
));--> statement-breakpoint
CREATE POLICY "agent_steps_read" ON "agent_steps" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()) and exists (select 1 from agent_runs r where r.id = run_id));--> statement-breakpoint
CREATE POLICY "agent_steps_add_own" ON "agent_steps" AS PERMISSIVE FOR INSERT TO "app_user" WITH CHECK (store_id = (select app.current_store_id()) and exists (
        select 1 from agent_runs r
        join agent_conversations c on c.id = r.conversation_id
        where r.id = run_id and r.status = 'running'
          and c.account_id = (select app.current_account_id())
      ));