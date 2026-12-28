// Only trusted server configuration can associate a production Clerk subject
// with an immutable, pre-cutover account. Never match sign-ins by email.
export function accountIdentity(subject: string): string {
  const raw = process.env.CLERK_ACCOUNT_MAP;
  if (!raw) return subject;
  const entries = Object.entries(JSON.parse(raw));
  const ids = new Set<string>();
  for (const [key, value] of entries) {
    if (
      !/^user_[a-zA-Z0-9]+$/.test(key) ||
      typeof value !== "string" ||
      !/^user_[a-zA-Z0-9]+$/.test(value) ||
      ids.has(value)
    ) {
      throw new Error("Invalid Clerk account mapping");
    }
    ids.add(value);
  }
  if (ids.has(subject)) throw new Error("Retired Clerk identity");
  return (
    (entries.find(([key]) => key === subject)?.[1] as string | undefined) ??
    subject
  );
}
