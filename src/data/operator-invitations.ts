import "server-only";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { accountIdentity } from "@/lib/account-identity";

type ClerkIdentity = {
  id: string;
  primaryEmailAddress: {
    emailAddress: string;
    verification: { status: string } | null;
  } | null;
};

// Only pass the server's currentUser() here. Store profiles are editable.
export async function claimOperatorInvitation(
  userId: string,
  user: ClerkIdentity | null,
) {
  const email = user?.primaryEmailAddress;
  if (
    !user ||
    email?.verification?.status !== "verified" ||
    accountIdentity(user.id) !== userId
  )
    return;

  await withTenant({ userId, storeId: null }, async (tx) => {
    await tx.execute(sql`set local role app_operator_claim`);
    await tx.execute(
      sql`select app.claim_operator_invitation(${email.emailAddress})`,
    );
  });
}
