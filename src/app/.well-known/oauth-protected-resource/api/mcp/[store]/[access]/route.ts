import { oauthResource } from "@/lib/mcp-oauth";

export async function GET(
  _request: Request,
  context: RouteContext<"/.well-known/oauth-protected-resource/api/mcp/[store]/[access]">,
) {
  const { store, access } = await context.params;
  const config = oauthResource(store, access);
  if (!config) return new Response(null, { status: 404 });
  return Response.json(
    {
      resource: config.resource,
      authorization_servers: [config.issuer],
      bearer_methods_supported: ["header"],
      resource_name: `Doorlist ${store} — ${access}`,
    },
    { headers: { "Access-Control-Allow-Origin": "*" } },
  );
}
