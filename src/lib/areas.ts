import type { Role } from "@/db/schema";

export type Area = { store: string; kind: "account" | "support" | "admin" };

/** Which gated part of a store a path belongs to. `null` means it's public. */
export function areaOf(pathname: string): Area | null {
  // Next.js matches routes on the decoded path, so /%61dmin is /admin.
  const match = decode(pathname).match(
    /^\/s\/([^/]+)\/(bookings|support|admin)(?=$|[/.])/i,
  );
  if (!match) return null;
  const kinds = { bookings: "account", support: "support", admin: "admin" };
  const kind = kinds[match[2].toLowerCase() as keyof typeof kinds];
  return { store: match[1], kind: kind as Area["kind"] };
}

function decode(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

export function mayEnter(area: Area, role: Role | undefined): boolean {
  return area.kind !== "admin" || role === "owner" || role === "staff";
}
