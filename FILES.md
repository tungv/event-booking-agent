# Doorlist file guide

Use **Go to Symbol** in your editor for names in backticks. In store routes, `[store]` is the store slug and `(shop)` is a folder that doesn’t appear in the URL.

## Follow a request

| Task | Start here | Follow the logic | Check the behavior |
| --- | --- | --- | --- |
| Book seats | [Event details](src/app/s/[store]/(shop)/events/[slug]/page.tsx) | [`bookAction`](src/app/s/[store]/(shop)/actions.ts) → [`createBookings`](src/data/bookings.ts) | [Authorization and capacity](tests/authorization.test.ts) |
| Change or cancel a booking | [Booking details](src/app/s/[store]/(shop)/bookings/[id]/page.tsx) | [Customer actions](src/app/s/[store]/(shop)/actions.ts) → [`changeBooking` and `cancelBooking`](src/data/bookings.ts) | [Booking rules](tests/authorization.test.ts) |
| Review a booking or refund | [Staff queue](src/app/s/[store]/admin/bookings/page.tsx) | [`resolveBookingAction`](src/app/s/[store]/admin/actions.ts) → [`resolveBooking`](src/data/bookings.ts) | [Payments and refunds](tests/payments.test.ts) |
| Edit events and sessions | [Event editor](src/app/s/[store]/admin/events/[id]/page.tsx) | [Staff actions](src/app/s/[store]/admin/actions.ts) → [Event and session writes](src/data/events.ts) | [Authorization](tests/authorization.test.ts) |
| Browse across stores | [Explore](src/app/explore/page.tsx) | [Cross-store results](src/data/explore.ts) → [`listPublishedEvents`](src/data/events.ts) | [Explore filters](tests/explore.test.ts) |
| Debug customer chat | [Support endpoint](src/app/s/[store]/support/route.ts) | [Shared request handler](src/agent/respond.ts) → [Support instructions and tools](src/agent/support-agent.ts) | [Support tests](tests/agent.test.ts) |
| Debug staff chat | [Admin endpoint](src/app/s/[store]/admin/assistant/route.ts) | [Shared request handler](src/agent/respond.ts) → [Staff instructions and tools](src/agent/event-agent.ts) | [Staff assistant tests](tests/event-agent.test.ts) |

## Identity, permissions and data

| File | What to look for |
| --- | --- |
| [src/lib/session.ts](src/lib/session.ts) | Clerk identity, store context and access checks. Start with `requireAccount` or `requireStaff` to see which store an action can use. |
| [src/db/client.ts](src/db/client.ts) | Database access through `withTenant`, `withScheduler` and `withPayments`. These set the context for Postgres permissions. |
| [src/db/schema.ts](src/db/schema.ts) | Drizzle tables, columns, keys and relationships. |
| [drizzle/0002_booking_rules.sql](drizzle/0002_booking_rules.sql) | Original booking policies and triggers. Search [later migrations](drizzle/) for the same function or policy name to see changes. |
| [src/lib/validation.ts](src/lib/validation.ts) | Form input schemas. Check here when a submission fails before reaching the database. |
| [src/lib/cache-tags.ts](src/lib/cache-tags.ts) | Store event and price cache tags. Live seat counts come from [`getAvailability`](src/data/events.ts). |

## Pages and shared UI

| Area | Files |
| --- | --- |
| Site navigation | [Root layout](src/app/layout.tsx) loads the shared shell. [Site header](src/components/site-header.tsx), [storefront layout](src/app/s/[store]/(shop)/layout.tsx) and [admin sidebar](src/components/sidebar.tsx) control separate navigation areas. |
| Events | [Storefront](src/app/s/[store]/(shop)/page.tsx) lists events. [Event card](src/components/event-card.tsx) renders a listing. [Session picker](src/components/session-picker.tsx) handles date selection. |
| Staff forms | [Event fields](src/components/event-fields.tsx), [session fields](src/components/session-fields.tsx) and [repeat fields](src/components/repeat-fields.tsx) contain the reusable inputs. |
| Store management | [Host management](src/app/s/[store]/admin/hosts/page.tsx) uses [host data](src/data/hosts.ts). [Account management](src/app/s/[store]/admin/accounts/page.tsx) uses [account data](src/data/accounts.ts). |
| Styling and sample data | [Global styles](src/app/globals.css) and [shared styles](src/components/styles.ts) define the look. [Design state](design/state.ts) describes the sample data you can set under `bun run design`. |

## Shopify and scheduled work

| File | What to look for |
| --- | --- |
| [src/data/payments.ts](src/data/payments.ts) | Checkout, refunds and reconciliation. Start with `syncPayment` for a status mismatch. A booking’s `paymentId` tells you whether Shopify handles it. |
| [src/app/api/shopify/webhooks/route.ts](src/app/api/shopify/webhooks/route.ts) | Incoming Shopify notifications. [Webhook tests](tests/shopify-webhooks.test.ts) cover how orders map to payments. |
| [src/shopify/factory.ts](src/shopify/factory.ts) | Shop client selection. [Fake shop](src/shopify/fake.ts) simulates Shopify for tests and design mode. |
| [vercel.json](vercel.json) | Deployment command and schedules for [extending series](src/app/api/extend-series/route.ts), [settling payments](src/app/api/settle-payments/route.ts) and [deleting old chats](src/app/api/forget-chats/route.ts). |
| [src/lib/repeat.ts](src/lib/repeat.ts) | Repeat-date calculations. [Endless series](src/data/endless-series.ts) handles adding future sessions. [Series tests](tests/extend-series.test.ts) cover the job. |

## Assistants and AgentOps

| Area | Files |
| --- | --- |
| Chat history | [Chat UI](src/components/chat.tsx) sends the latest input. [Chat handling](src/agent/chat.ts) receives it and restores history from [private saved chats](src/data/chats.ts). |
| Model and limits | [Model selection](src/agent/model.ts), [topic guard](src/agent/guard.ts) and [usage checks](src/data/assistant-usage.ts) control how a turn runs. |
| Trace a failure | [Trace capture](src/agent/trace.ts) records the run. [Trace queries](src/data/traces.ts) supply the [AgentOps list](src/app/agentops/page.tsx) and [run detail](src/app/agentops/[id]/page.tsx). |
| Investigate a run | [Investigation endpoint](src/app/agentops/investigate/route.ts) calls the [investigator](src/agent/investigator.ts). See [investigator tests](tests/investigator.test.ts). |
| Personal agents | [MCP server](src/lib/mcp-server.ts) exposes tools. [OAuth](src/lib/mcp-oauth.ts) and [manual tokens](src/lib/mcp-token.ts) handle access. |
| Evaluate changes | [Eval runner](evals/run.ts) runs [scenarios](evals/scenarios/). [Checks](evals/checks.ts) and [rubrics](evals/rubrics.yaml) describe expected behavior. |

For commands and setup, see [package.json](package.json) and [Run it](README.md#run-it). Read [AGENTS.md](AGENTS.md) before editing, especially before running migrations.
