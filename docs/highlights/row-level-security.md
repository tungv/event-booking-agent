[← Reviewer guide](../reviewer-guide.md)

# Row-level security

Alice books a seat. Another customer, Mallory, gives the assistant Alice’s exact booking ID and asks to cancel it. What happens if the model calls the tool?

In the [authorization test](../../tests/authorization.test.ts#L1057), the lookup returns no booking. Changing or cancelling it returns `NOT_FOUND`. Trying to create a booking under Alice’s account returns `FORBIDDEN`. The test calls the booking functions directly, so the result holds even when the assistant skips a refusal.

## Follow the request into Postgres

1. **Identify the caller.** Clerk supplies the user identity. Doorlist resolves the store on the server. The assistant acts with the customer’s permissions. A tool call ID helps trace a write and grants no extra access.
2. **Scope the transaction.** [withTenant](../../src/db/client.ts#L47) switches to `app_user` because Neon’s default connection role bypasses row-level security. The [transaction-local settings](../../src/db/client.ts#L95) expire when the transaction ends, so the next request on the pooled connection does not inherit Alice’s identity.
3. **Resolve membership.** [Postgres looks up the account and role](../../drizzle/0000_authorization.sql#L29) using both user and store IDs. Someone who owns one store can be a customer in another.
4. **Apply the booking policies.** [The schema](../../src/db/schema.ts#L748) defines which rows a query can see or change, even if the application query omits an ownership filter.

| Operation as `app_user` | What Postgres checks |
| --- | --- |
| Read | The booking belongs to the current store and the caller owns the booking or has staff or owner access there. |
| Insert | The new booking belongs to the current store and the caller’s own account. |
| Update | Both the original and proposed rows must satisfy the access rule. A customer cannot transfer a booking to someone else. |

## Where row-level security stops

A customer can change their own reservation. That does not entitle them to mark it paid. [Separate booking rules](../../tests/authorization.test.ts#L1090) enforce that distinction. A [composite foreign key](../../tests/authorization.test.ts#L285) also prevents a booking from pointing to another store’s session. See the [database diagram](database.md) for those relationships.

The server must still supply the correct identity. Payments and scheduled jobs use [separate database roles](../../src/db/client.ts#L51). AgentOps operators can inspect traces across stores, a separate [access-control limitation](https://github.com/tungv/event-booking-agent/issues/74).

Run `bun run test tests/authorization.test.ts` to check these cases. The [schema coverage test](../../tests/authorization.test.ts#L900) also flags any ordinary table in the public schema with row-level security disabled. The behavioral tests check what the policies actually allow.
