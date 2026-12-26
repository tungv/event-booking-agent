import { findMembership } from "@/data/accounts";
import { oauthResource } from "@/lib/mcp-oauth";
import { issueToken } from "@/lib/mcp-token";
import { requireAccount, requireUser } from "@/lib/session";

const headers = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
type Context = RouteContext<"/api/mcp/[store]/connect">;

export async function GET(request: Request, context: Context) {
  const { store } = await context.params;
  const user = await requireUser(new URL(request.url).pathname);
  const membership = await findMembership(store, user);
  const bookings = oauthResource(store, "bookings");
  const owner = membership?.role === "owner" && oauthResource(store, "owner");
  const manual = (process.env.MCP_TOKEN_SECRET?.length ?? 0) >= 32;
  return new Response(
    `<!doctype html><meta name="viewport" content="width=device-width"><title>Connect Doorlist</title>
 <h1>Connect your agent to Doorlist</h1>
 ${
   bookings
     ? `<p>Add a Streamable HTTP server in your MCP client. Enter the URL below, then sign in and approve access in your browser.</p>
 <h2>Personal bookings</h2><code>${bookings.resource}</code>
 <p>View, book, change and cancel your reservations. Connecting opens a store account if needed.</p>
 ${owner ? `<h2>Owner access</h2><code>${owner.resource}</code><p>Includes personal bookings plus creating and cancelling events and adding sessions.</p>` : ""}`
     : manual
       ? ""
       : "<p>Agent access is disabled.</p>"
 }
 ${
   manual
     ? `<h2>Manual token</h2>
 <p>Only share the token with a trusted MCP client. It lasts 24 hours and allows the agent to view, book, change and cancel your reservations in this store. This opens a store account if needed.</p>
 <form method="post"><button>Get booking token</button>
 ${membership?.role === "owner" ? '<p>Owner access also allows creating and cancelling events and adding sessions.</p><button name="owner" value="yes">Get owner token</button>' : ""}</form>`
     : ""
 }`,
    { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } },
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
