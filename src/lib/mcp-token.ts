import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const grant = z.object({
  storeId: z.string(),
  userId: z.string(),
  accountId: z.string(),
  owner: z.boolean(),
  expires: z.number(),
});

function sign(body: string, key: string) {
  return createHmac("sha256", key).update(body).digest();
}

export function issueToken(
  access: Omit<z.infer<typeof grant>, "expires">,
  key: string,
) {
  const expires = Date.now() + 24 * 60 * 60 * 1000;
  const body = Buffer.from(JSON.stringify({ ...access, expires })).toString(
    "base64url",
  );
  return {
    token: `${body}.${sign(body, key).toString("base64url")}`,
    expires: new Date(expires),
  };
}

export function readToken(
  token: string,
  key: string,
  storeId: string,
  now = Date.now(),
) {
  const match = /^([\w-]+)\.([\w-]{43})$/.exec(token);
  if (
    !match ||
    !timingSafeEqual(
      Buffer.from(match[2]),
      Buffer.from(sign(match[1], key).toString("base64url")),
    )
  )
    return null;
  const access = grant.parse(
    JSON.parse(Buffer.from(match[1], "base64url").toString()),
  );
  return access.storeId === storeId && access.expires > now ? access : null;
}
