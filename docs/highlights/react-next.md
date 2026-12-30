[← Reviewer guide](../reviewer-guide.md)

# React and Next.js structure

Open a store page. The event title and description can come from a shared cache, while the next available date and seat count must reflect current bookings.

| Follow the request | Responsibility |
| --- | --- |
| [Store route](../../src/app/s/%5Bstore%5D/%28shop%29/page.tsx) | Server Components assemble the event list. |
| [Event queries](../../src/data/events.ts) | Cache published event data by store. Staff edits invalidate that store’s tag. |
| [Ticket stub](../../src/components/next-session.tsx) | A Suspense boundary lets the page stream live availability separately. |
| [Booking actions](../../src/app/s/%5Bstore%5D/%28shop%29/actions.ts) | Server actions establish the caller’s store and account before a write. |
| [Booking transaction](../../src/data/bookings.ts) | Database checks decide whether the seats are still available when the customer submits. |

![The store page shows published event details on the left and live dates and remaining seats on each ticket stub](../images/store.png)

The same split appears in AgentOps. The [workspace](../../src/app/agentops/workspace.tsx) streams panels behind independent Suspense boundaries. The [investigator client](../../src/app/agentops/investigator.tsx) submits a question and displays progress as the [route handler](../../src/app/agentops/investigate/route.ts) streams events.

**Try it.** In design mode, open a store in two tabs. Make a booking in one and reload the other. The available seats should change without editing the event description.
