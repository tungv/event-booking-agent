import { expect, test } from "bun:test";
import { challenge, consentAccess, oauthResource } from "@/lib/mcp-oauth";

const env = {
  MCP_PUBLIC_ORIGIN: "https://doorlist.example/",
  MCP_CLERK_ISSUER: "https://auth.example/",
};
test("MCP challenges point to metadata for the exact store and permission", () => {
  const booking = oauthResource("supper-club", "bookings", env);
  if (!booking) throw new Error("missing configuration");
  expect(booking.resource).toBe(
    "https://doorlist.example/api/mcp/supper-club/bookings",
  );
  expect(booking.issuer).toBe("https://auth.example");
  expect(booking.owner).toBe(false);
  const response = challenge(booking.metadata);
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toBe(
    'Bearer resource_metadata="https://doorlist.example/.well-known/oauth-protected-resource/api/mcp/supper-club/bookings"',
  );
  const owner = oauthResource("supper-club", "owner", env);
  expect(owner?.owner).toBe(true);
  expect(owner?.resource).not.toBe(booking.resource);
  expect(booking.resource).not.toBe(
    oauthResource("another", "bookings", env)?.resource,
  );
});
test("OAuth discovery fails closed for missing settings and unexpected paths", () => {
  expect(oauthResource("club", "owner", {})).toBeNull();
  expect(oauthResource("club", "staff", env)).toBeNull();
  expect(oauthResource("../club", "owner", env)).toBeNull();
});

test("consent matches the exact store and authority in the requested audience", () => {
  const base = "https://doorlist.example/api/mcp/supper-club";
  const bookings = `${base}/bookings`;
  const owner = `${base}/owner`;
  expect(consentAccess(bookings, env)).toEqual({
    slug: "supper-club",
    owner: false,
  });
  expect(consentAccess(owner, env)).toEqual({
    slug: "supper-club",
    owner: true,
  });
  for (const invalid of [
    [bookings, owner],
    owner.replace("doorlist.example", "other.example"),
    `${owner}?access=bookings`,
    `${base}/other`,
    `${base}/../bookings`,
    "",
  ]) {
    expect(consentAccess(invalid, env)).toBeNull();
  }
});
