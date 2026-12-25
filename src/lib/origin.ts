import "server-only";
import { headers } from "next/headers";

/** Where this request reached the app, like "https://example.com". */
export async function requestOrigin(): Promise<string> {
  const sent = await headers();
  const host = sent.get("host") ?? "localhost:3000";
  const protocol = sent.get("x-forwarded-proto") ?? "http";
  return `${protocol}://${host}`;
}
