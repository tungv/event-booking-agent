import { accountIdentity } from "@/lib/account-identity";
import "server-only";
import { auth, currentUser } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { findMembership, joinStore } from "@/data/accounts";
import { claimOperatorInvitation } from "@/data/operator-invitations";
import { getStoreBySlug } from "@/data/stores";
import { isOperator } from "@/data/traces";
import { DomainError } from "@/db/errors";

export const getUserId = cache(async () => {
  const { userId } = await auth();
  return userId ? accountIdentity(userId) : null;
});

/**
 * Resolves the store in the URL and who the caller is in it. The store always
 * comes from its slug and the user always from Clerk, never from form fields.
 */
export const getStoreContext = cache(async (slug: string) => {
  const store = await getStoreBySlug(slug);
  if (!store) notFound();
  const userId = await getUserId();
  const membership = userId ? await findMembership(slug, userId) : null;
  return { store, membership, tenant: { storeId: store.id, userId } };
});

export async function requireUser(returnTo: string): Promise<string> {
  const userId = await getUserId();
  if (!userId) {
    redirect(`/sign-in?redirect_url=${encodeURIComponent(returnTo)}`);
  }
  return userId;
}

/** For pages. The proxy has already refused outsiders; this doesn't rely on it. */
export async function requireStaff(slug: string) {
  const context = await getStoreContext(slug);
  const { membership } = context;
  if (membership?.role !== "owner" && membership?.role !== "staff") notFound();
  return {
    ...context,
    accountId: membership.accountId,
    isOwner: membership.role === "owner",
  };
}

export const requireOperator = cache(async () => {
  const tenant = { userId: await requireUser("/agentops"), storeId: null };
  if (!(await isOperator(tenant))) {
    await claimOperatorInvitation(tenant.userId, await currentUser());
    if (!(await isOperator(tenant))) notFound();
  }
  return tenant;
});

export async function requireOwner(slug: string) {
  const context = await requireStaff(slug);
  if (!context.isOwner) notFound();
  return context;
}

export async function currentProfile() {
  const user = await currentUser();
  if (!user) return null;
  return {
    userId: accountIdentity(user.id),
    profile: {
      name: user.fullName ?? user.username ?? "",
      email: user.primaryEmailAddress?.emailAddress ?? "",
    },
  };
}

/** The customer account of the signed-in user in this store, opened on demand. */
export async function requireAccount(slug: string) {
  const { store } = await getStoreContext(slug);
  const user = await currentProfile();
  if (!user) throw new DomainError("SIGN_IN", "Sign in to do that.");
  const tenant = { storeId: store.id, userId: user.userId };
  const accountId = await joinStore(tenant, user.profile);
  return { store, tenant, accountId };
}
