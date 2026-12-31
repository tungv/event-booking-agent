import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import type { ChatOwner } from "./chats";

const limits = {
  minute: "You've reached the per-minute request limit. Try again in a minute.",
  day: "You've reached the daily request limit. Try again after midnight UTC.",
  concurrent:
    "Wait for your current assistant request to finish, then try again.",
};

/** The lock lasts one transaction. Only the lease survives during inference. */
export async function admitAssistant({
  tenant,
  agent,
}: Pick<ChatOwner, "tenant" | "agent">) {
  const {
    rows: [result],
  } = await withTenant(tenant, (tx) =>
    tx.execute<
      | { lease: string; reason: null }
      | { lease: null; reason: keyof typeof limits }
    >(sql`select * from app.admit_assistant(${agent})`),
  );
  if (result.reason !== null) return { denied: limits[result.reason] };
  return {
    release: async () => {
      await withTenant(tenant, (tx) =>
        tx.execute(
          sql`select app.release_assistant(${agent}, ${result.lease})`,
        ),
      );
    },
  };
}
