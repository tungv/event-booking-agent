ALTER TABLE "agent_steps" ADD COLUMN "cached_input_tokens" integer;--> statement-breakpoint
ALTER TABLE "agent_steps" ADD COLUMN "cost_usd" numeric(14, 10);