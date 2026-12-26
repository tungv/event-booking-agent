/** Use the registered public URL, never a caller-supplied Host, as audience. */
export function oauthResource(
  store: string,
  access: string,
  env: Record<string, string | undefined> = process.env,
) {
  const origin = env.MCP_PUBLIC_ORIGIN;
  const issuer = env.MCP_CLERK_ISSUER;
  if (
    !origin ||
    !issuer ||
    !/^[a-z0-9-]+$/.test(store) ||
    (access !== "bookings" && access !== "owner")
  )
    return null;
  const path = `/api/mcp/${store}/${access}`;
  const base = new URL(origin).origin;
  return {
    origin: base,
    resource: base + path,
    issuer: new URL(issuer).origin,
    metadata: `${base}/.well-known/oauth-protected-resource${path}`,
    owner: access === "owner",
  };
}

export function challenge(metadata: string) {
  return new Response(null, {
    status: 401,
    headers: {
      "WWW-Authenticate": `Bearer resource_metadata="${metadata}"`,
      "Cache-Control": "no-store",
    },
  });
}

/** Only describe a single, exact audience that this server accepts. */
export function consentAccess(
  resource: string | string[] | undefined,
  env: Record<string, string | undefined> = process.env,
) {
  if (typeof resource !== "string") return null;
  const match = /\/api\/mcp\/([a-z0-9-]+)\/(owner|bookings)$/.exec(resource);
  if (!match) return null;
  const [, slug, access] = match;
  const config = oauthResource(slug, access, env);
  return config?.resource === resource ? { slug, owner: config.owner } : null;
}
