import { findMembership } from "@/data/accounts";
import { getStoreBySlug } from "@/data/stores";
import { serveMcp } from "@/lib/mcp-server";
import { readToken } from "@/lib/mcp-token";
export async function POST(
  request: Request,
  context: RouteContext<"/api/mcp/[store]">,
) {
  const origin = new URL(request.url).origin;
  const source = request.headers.get("origin");
  if (source && source !== origin) return new Response(null, { status: 403 });
  const { store: slug } = await context.params;
  const store = await getStoreBySlug(slug);
  if (!store) return new Response(null, { status: 404 });
  const header = request.headers.get("authorization");
  let access: ReturnType<typeof readToken> = null;
  if (header !== null) {
    const key = process.env.MCP_TOKEN_SECRET;
    if (key && key.length >= 32 && header.startsWith("Bearer "))
      access = readToken(header.slice(7), key, store.id);
    const member = access && (await findMembership(slug, access.userId));
    if (
      !access ||
      member?.accountId !== access.accountId ||
      (access.owner && member.role !== "owner")
    )
      return new Response(null, {
        status: 401,
        headers: { "WWW-Authenticate": "Bearer" },
      });
  }
  return serveMcp(request, store, access, origin);
}
