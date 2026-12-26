import { findMembership } from "@/data/accounts";
import { issueToken } from "@/lib/mcp-token";
import { requireAccount } from "@/lib/session";

const headers = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
type Context = RouteContext<"/api/mcp/[store]/connect">;

export async function GET(request: Request, context: Context) {
  const { store } = await context.params;
  return Response.redirect(
    new URL(`/s/${encodeURIComponent(store)}/bookings/connect`, request.url),
    307,
  );
}

export async function POST(request: Request, context: Context) {
  const url = new URL(request.url);
  if (request.headers.get("origin") !== url.origin)
    return new Response(null, { status: 403 });
  const key = process.env.MCP_TOKEN_SECRET;
  if (!key || key.length < 32)
    return new Response("MCP tokens are disabled.", { status: 503 });
  const { store: slug } = await context.params;
  const owner = (await request.formData()).get("owner") === "yes";
  const { store, tenant, accountId } = await requireAccount(slug);
  if (owner && (await findMembership(slug, tenant.userId))?.role !== "owner")
    return new Response(null, { status: 403 });
  const { token, expires } = issueToken({ ...tenant, accountId, owner }, key);
  return new Response(
    `Streamable HTTP endpoint: ${url.origin}/api/mcp/${store.slug}\nAccess: ${owner ? "owner" : "bookings"}\nExpires: ${expires.toISOString()}\nAuthorization: Bearer ${token}`,
    { headers },
  );
}
