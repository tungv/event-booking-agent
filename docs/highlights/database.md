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

[Drizzle schema](../../src/db/schema.ts) · [Tenant transactions](../../src/db/client.ts) · [Receipt migration](../../drizzle/0035_booking_outcomes.sql) · [Authorization tests](../../tests/authorization.test.ts)
