import { clerkClient } from "@clerk/nextjs/server";
import { findMembership, joinStore } from "@/data/accounts";
import { getStoreBySlug } from "@/data/stores";
import { accountIdentity } from "@/lib/account-identity";
import { challenge, oauthResource } from "@/lib/mcp-oauth";
import { serveMcp } from "@/lib/mcp-server";

type Context = RouteContext<"/api/mcp/[store]/[access]">;
async function handle(request: Request, context: Context) {
  const { store: slug, access } = await context.params;
  const config = oauthResource(slug, access);
  if (!config) return new Response(null, { status: 404 });
  const origin = request.headers.get("origin");
  if (origin && origin !== config.origin)
    return new Response(null, { status: 403 });
  if (!/^Bearer \S+$/i.test(request.headers.get("authorization") ?? ""))
    return challenge(config.metadata);
  const clerk = await clerkClient();
  const state = await clerk.authenticateRequest(request, {
    acceptsToken: "oauth_token",
    audience: config.resource,
  });
  const subject = state.toAuth()?.userId;
  const userId = subject && accountIdentity(subject);
  if (!subject || !userId) return challenge(config.metadata);
  if (request.method === "GET")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const store = await getStoreBySlug(slug);
  if (!store) return new Response(null, { status: 404 });
  const member = await findMembership(slug, userId);
  if (config.owner && member?.role !== "owner")
    return new Response(null, { status: 403 });
  let accountId = member?.accountId;
  if (!accountId) {
    const user = await clerk.users.getUser(subject);
    accountId = await joinStore(
      { storeId: store.id, userId },
      {
        name: user.fullName ?? user.username ?? "",
        email: user.primaryEmailAddress?.emailAddress ?? "",
      },
    );
  }
  return serveMcp(
    request,
    store,
    { accountId, userId, owner: config.owner },
    config.origin,
  );
}
export { handle as POST, handle as GET };
