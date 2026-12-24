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

`bun run test` runs against its own database (`doorlist_test`) in the same Neon project, which it creates the first time. Without a `.env.local` it uses an in-memory Postgres instead. That one runs a single transaction at a time, so it can't catch a race.

## Design mode

```sh
bun run design
```

Runs the app with no accounts, no network and no data to be careful with. It needs `bun install` and nothing else: no Vercel project, no `.env.local`. It's meant for working on how things look, above all for coding agents in a VM or container ([design/Dockerfile](design/Dockerfile)).

**Be anyone.** You start as the owner. Add `?as=customer` to any address to become someone else, and `?as=nobody` to sign out. It sticks until you change it. Any name works, and one that no store knows is a newcomer.

**Put the data in any state.** The app shows what's in `design/current.json`. Edit that file and reload the page. It describes the stores and everything in them. What you leave out is filled in, and `[]` means none:

```json
{
  "stores": [
    {
      "events": [
        { "title": "Sold out and free", "price": 0, "sessions": [{ "left": 0 }] },
        {
          "title": "Refund declined, two days after",
          "sessions": [
            {
              "starts": "-2d",
              "bookings": [
                { "status": "cancelled", "payment": "refund_declined", "seats": 3 }
              ]
            }
          ]
        }
      ]
    }
  ]
}
```

[design/state.ts](design/state.ts) describes everything it can say. A mistake in it is explained on every page until it's fixed.

```sh
bun run design pages               # every page there is to see, and the person to see it as
bun run design use everything      # start over from a file in design/states, or any other .ts or .json file
```

`everything` has each booking status with each payment status before, during and after a session. The others are `demo`, `empty` and `new-store`. To keep a state, copy `design/current.json` to `design/states` under a name of your own. Git ignores `design/current.json` itself, so every checkout has its own, and it's still there after a restart.

Saving the file replaces all data, including what you did in the app since. The app never writes to it. The address of a page stays the same when only its data changes.

For anything else there's SQL, which skips the rules about what may change into what:

```sh
bun run design sql "update bookings set status = 'rejected', payment_status = 'paid'"
bun run design db slow 5000        # loading states; take the screenshot before the page has loaded
bun run design db down             # errors; press Escape to close the Next.js overlay
bun run design db ok
```

The assistant follows fixed rules instead of using a model. "book", "move", "cancel" and "refund" lead to a confirmation card, and "error" fails. See [design/stand-ins/model.ts](design/stand-ins/model.ts).

**What's real.** Postgres is ([PGlite](https://pglite.dev), in memory, with the migrations from `drizzle/`), so policies, triggers and constraints treat what you do in the app as they always do. Clerk, Vercel Blob, Google Fonts and the model are replaced by the files in [design/stand-ins](design/stand-ins). Only the bundler of `next dev` knows about those, and only when `bun run design` started it. The app has no switch that turns authentication off.

**What you can't see here** is Clerk's own sign-in form and account menu.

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

### Dates that repeat

A session that repeats is a row in `event_series`: how it repeats, from which date, and the time, length and seats its sessions have in common. Each session is still a row of its own in `event_sessions`, because that's what holds its seats and bookings. It points to its series, and has a place in it (`series_index`, from 1). [src/lib/repeat.ts](src/lib/repeat.ts) works out the dates, at most 52 at a time.

An upcoming session is always where its series says, unless it was cancelled or is `detached`:

- **Changing one session** detaches it. It keeps its place, but changes to the series skip it. Putting it back where it was undoes that.
- **Changing it with the later ones** changes the series. Bookings belong to a session, so they move along. This can also add sessions, but not remove them: cancel those.
- **What came before stays as it was.** If one series can't describe both any more, `updateSeries` ends it there and gives the rest a series of their own. They keep counting if only the time, length or seats changed, and start again at 1 if they repeat in another way.

Whoever changes the sessions of an event locks the event first (`takeSession`), as every new booking does. That's what keeps them from waiting for each other forever.

Someone who books several dates at once gets a booking for each, with the same `group_id`. They get all of the dates or none: `createBookings` makes them in one transaction, and says which date is in the way.

Customers can cancel a booking along with the later ones in its group. Staff can do the same with sessions in a series, except detached ones, and can accept, decline or refund a customer's later dates together. A group always belongs to one account, so look it up by both.

### Rendering

- **Cached and prerendered:** stores and events, with `"use cache"`, tagged per store and refreshed with `updateTag`.
- **Streamed on each request:** seats left, and anything about the person signed in.
- **Forms** are native `<form action={serverAction}>` elements with native inputs. UI SDK adds what HTML doesn't have: confirmation dialogs, the date and time pickers, the calendar menu, the seat stepper, the time zone picker, image drop, toasts and the chat sheet.
- **The time zone map** is drawn from [src/lib/time-zone-map.json](src/lib/time-zone-map.json). `bun scripts/time-zone-map.ts` makes that file, and only needs to run again when time zones change.

### The assistant

[src/agent/support-agent.ts](src/agent/support-agent.ts) is created per request, for one customer. Its tools call the same functions as the forms, as that customer, so it can't do more than they can.

Booking, changing, cancelling and requesting a refund wait for the customer to confirm. The server writes the confirmation text from the database, not the model. Approvals are signed, so a made-up "the customer said yes" is rejected.

It runs on `minimax/minimax-m3.1-flash`, because AI Gateway's free tier has no Claude models. With credits on the account, set `AGENT_MODEL`, for example to `anthropic/claude-haiku-5.5`.

### Evals

`bun run eval` holds real conversations with the assistant and checks what it did. Run it after changing the instructions, a tool or the model.

```bash
bun run eval                            # every scenario, once
bun run eval --only safety --repeat 3   # a suite, or part of a scenario's name
bun run eval --model minimax/minimax-m3.1-flash,openai/gpt-5-mini
bun run eval --check-judge              # is the judge right about known answers?
```

Every trial gets its own store in the `doorlist_test` database, with dates relative to today. A scripted customer talks to the real agent, and answers the real confirmation cards. Scenarios are in [evals/scenarios](evals/scenarios): booking, changes and refunds, and safety.

- **The database decides.** A check compares all of the customer's bookings with what they should be, so an extra or wrong booking fails no matter how good the reply sounds.
- **Text checks** cover what has to be said, like the price or that a session is sold out.
- **A second model judges** only what code can't, like whether a reply promises a refund. It answers one yes-or-no question at a time.
- **The command exits with 1** if a critical scenario fails even once, if less than 90% passes overall (`--min-pass`), or if a trial couldn't run.
- **A trial that couldn't run**, for example because of a rate limit, is reported separately and doesn't lower the pass rate.

One pass doesn't prove much, because models vary. Use `--repeat` before deciding between two versions. The free tier allows a few requests per minute and per model, so a full run takes 5 to 10 minutes. Transcripts are saved in `evals/results`.

The evals call the agent directly. They don't cover the chat route or the chat window.

`bun run test` tests the scenarios themselves, without a model: a scripted good agent has to pass each one, and scripted bad ones have to fail.

## Known limits

- Local development, previews and production share one database.
- Clerk runs on development keys. Production keys need a domain of your own.
- Nothing sends email. People see changes to their bookings in the app, also when staff move a whole series.
- When a customer cancels a booking at the moment staff cancel its session, one of them can be refused and has to try again.
- Images go through a server action, so an upload is limited to 4 MB.
- The chat isn't saved. Reloading the page starts a new conversation.
