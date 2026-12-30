[← Reviewer guide](../reviewer-guide.md)

# Database diagram

A booking belongs to one customer account and one session. A single tool execution can book several dates. The receipt connects those bookings to the exact attempt, even if the assistant times out.

```mermaid
erDiagram
    stores ||--o{ store_accounts : has
    stores ||--o{ events : publishes
    events ||--o{ event_sessions : schedules
    store_accounts ||--o{ bookings : makes
    event_sessions ||--o{ bookings : receives
    payments o|--o{ bookings : covers
    bookings ||--o{ booking_activity : records
    bookings ||--o| booking_receipts : has
    store_accounts ||--o{ agent_conversations : starts
    agent_conversations ||--o{ agent_messages : saves
    agent_conversations ||--o{ agent_runs : contains
    agent_runs ||--o{ agent_steps : contains
    agent_steps o|..o{ booking_receipts : correlates
```

This is a subset of the schema. The dashed line represents a lookup by step ID. The booking and its receipt commit together, while trace data can arrive later. A missing receipt leaves the outcome unknown.

**Tenant isolation.** Foreign keys include the store ID on tenant relationships. The application switches to a restricted database role inside each tenant transaction. Postgres policies determine row access, and triggers enforce allowed changes.

**Operator access.** The receipt lookup verifies the operator, store, account and tool execution. Only current booking statuses leave that lookup. Payment is checked separately.

See [row-level security](row-level-security.md) for how Postgres decides who can read or change a booking.

## Walk through a two-date booking

A customer requests two seats for each of two workshops. The dates belong to one event, but only the first date has enough room. Leaving a booking for the first date would turn a single request into a partial purchase the customer never approved.

The [booking transaction](../../src/data/bookings.ts#L128) checks the requested sessions and processes them in a consistent order. If a later insert fails, the earlier insert rolls back too. The [group booking test](../../tests/authorization.test.ts#L1652) checks both the unchanged state and the date reported to the customer.

## Which layer enforces which rule?

| Question | Where to look |
| --- | --- |
| Can this account see the row? | [Tenant transaction](../../src/db/client.ts#L86). The role, user and store settings last for this transaction so the pooled connection can be reused. |
| Can this booking point to a session in another store? | [Composite keys in the schema](../../src/db/schema.ts#L685) and the [cross-store test](../../tests/authorization.test.ts#L285). |
| What if twelve customers request five seats? | The [contention test](../../tests/authorization.test.ts#L1127) expects five successes, seven refusals and zero seats remaining. |

The in-memory test database serializes transactions. It can check the final counts, but a separate PostgreSQL test branch is needed to exercise real lock contention. Follow the [receipt lookup](booking-outcomes.md) to see how an operator later verifies the write.
