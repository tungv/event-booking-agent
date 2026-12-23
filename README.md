# Doorlist

A multi-tenant event booking platform, built to learn current Next.js patterns. Each store has its own events, hosts, bookings and accounts. Customers book seats and manage their bookings themselves, or ask an AI assistant to do it. Staff run everything from a back office.

It isn't a production app. No payment is taken: "approve payment" and "approve refund" only record a decision.

Live: https://event-booking-agent.vercel.app

## Stack

| Concern | Choice |
| --- | --- |
| Framework | Next.js 16.5 with Cache Components (Partial Prerendering) and the React Compiler |
| Data | Neon Postgres through Drizzle, with row-level security |
| Auth | Clerk, for identity only. Roles live in the database |
| Media | Vercel Blob |
| Client behavior | [UI SDK](https://ui-sdk.dev) |
| Assistant | AI SDK `ToolLoopAgent` through Vercel AI Gateway |

## Run it

```sh
bun install
vercel link            # the event-booking-agent project
vercel env pull        # writes .env.local
bun run db:migrate
bun run db:seed        # two demo stores; skips the ones that exist
bun run dev
```

`vercel env pull` also refreshes the token the assistant uses for AI Gateway. That token expires after about 12 hours, so pull again when the assistant stops answering locally.

To manage a demo store, sign up in the app first, then:

```sh
bun run db:grant-role saigon-supper-club you@example.com owner
```

Or open a store of your own at `/new`. You'll be its owner.

`bun run test` runs against its own database (`doorlist_test`) in the same Neon project, which it creates the first time.

## How it works

### Tenants

A store lives at `/s/[store]`. Every tenant table has a `store_id`, and foreign keys between tenant tables include it, so a booking can't point at another store's session.

One Clerk user can have an account in many stores. Each is a separate row in `store_accounts` with its own role (`owner`, `staff` or `customer`), opened the first time the person books or uses the assistant there. Clerk organizations aren't used.

### Authorization

1. **Proxy** ([src/proxy.ts](src/proxy.ts)). Turns people away from `/bookings`, `/support` and `/admin` before anything renders.
2. **Database** ([drizzle/](drizzle), [src/db/client.ts](src/db/client.ts)). Always applies, whatever the application code does.

The proxy only sees the URL. The store a server action works on is one of its arguments, so the owner of store A could pass the proxy and name store B. Server actions look the role up again, and so does Postgres.

`withTenant` is the only way to query. It opens a transaction, switches to a role that can't bypass row-level security, and tells Postgres who is asking and in which store. It never says what they may do: policies look the role up themselves. The switch matters because Neon's default role ignores row-level security.

Policies decide which rows someone can touch. Triggers decide which changes they can make: a customer can cancel a booking, but not confirm it or mark it as paid. A `CHECK` constraint on the seat count makes overselling impossible.

### Rendering

- **Cached and prerendered:** stores and events, with `"use cache"`, tagged per store and refreshed with `updateTag`.
- **Streamed on each request:** seats left, and anything about the person signed in.
- **Forms** are native `<form action={serverAction}>` elements with native inputs. UI SDK adds what HTML doesn't have: confirmation dialogs, the calendar menu, the seat stepper, image drop, toasts and the chat sheet.

### The assistant

[src/agent/support-agent.ts](src/agent/support-agent.ts) is created per request, for one customer. Its tools call the same functions as the forms, as that customer, so it can't do more than they can.

Booking, changing, cancelling and requesting a refund wait for the customer to confirm. The server writes the confirmation text from the database, not the model. Approvals are signed, so a made-up "the customer said yes" is rejected.

It runs on `minimax/minimax-m3.1-flash`, because AI Gateway's free tier has no Claude models. With credits on the account, set `AGENT_MODEL`, for example to `anthropic/claude-haiku-5.5`.

## Known limits

- Local development, previews and production share one database.
- Clerk runs on development keys. Production keys need a domain of your own.
- Nothing sends email. People see changes to their bookings in the app.
- Images go through a server action, so an upload is limited to 4 MB.
- The chat isn't saved. Reloading the page starts a new conversation.
