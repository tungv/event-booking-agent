/**
 * Gives a signed-up user a role in a store. For the demo stores, whose owner
 * isn't a real person. It connects as the database owner, past row-level
 * security, so it only belongs on a developer's machine.
 *
 *   bun run db:grant-role saigon-supper-club you@example.com owner
 */
import { createClerkClient } from "@clerk/backend";
import { Client } from "pg";
import { accountIdentity } from "@/lib/account-identity";

const [slug, email, role = "owner"] = process.argv.slice(2);
if (!slug || !email || !["owner", "staff", "customer"].includes(role)) {
  console.error("Usage: bun run db:grant-role <store> <email> [owner|staff]");
  process.exit(1);
}

const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const { data: users } = await clerk.users.getUserList({
  emailAddress: [email],
});
if (users.length === 0) {
  console.error(`Nobody has signed up with ${email} yet.`);
  process.exit(1);
}
const [user] = users;

const client = new Client({
  connectionString: process.env.DATABASE_URL_UNPOOLED?.replace(
    "sslmode=require",
    "sslmode=verify-full",
  ),
});
await client.connect();
try {
  await client.query("begin");
  // The guard on role changes asks for an owner, so act as the store's first.
  await client.query(
    `select set_config('app.store_id', s.id::text, true),
            set_config('app.user_id', a.user_id, true)
     from stores s join store_accounts a on a.store_id = s.id and a.role = 'owner'
     where s.slug = $1 limit 1`,
    [slug],
  );
  const { rowCount } = await client.query(
    `insert into store_accounts (store_id, user_id, role, name, email)
     select id, $2, $3::account_role, $4, $5 from stores where slug = $1
     on conflict (store_id, user_id) do update set role = excluded.role`,
    [slug, accountIdentity(user.id), role, user.fullName ?? "", email],
  );
  await client.query("commit");
  console.log(
    rowCount ? `${email} is now ${role} of ${slug}.` : `No store "${slug}".`,
  );
} finally {
  await client.end();
}
