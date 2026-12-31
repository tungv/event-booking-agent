# Doorlist

A multi-tenant event booking platform, built to learn current Next.js patterns. Each store has its own events, hosts, bookings and accounts. Customers book seats and manage their bookings themselves, or ask an AI assistant to do it. Staff run everything from a back office, where another assistant manages events and hosts, reviews booking queues and reports on performance.

A store can take payments through its own Shopify shop. In a store that isn't connected to one, no payment is taken: "approve payment" and "approve refund" only record a decision.

Live: https://doorlist.tungv.com

[Product brief](docs/product/agentops-brief.pdf) · [Reviewer guide](docs/reviewer-guide.md) · [File guide](FILES.md) · [Contributing](contribution.md)

## Stack

| Concern | Choice |
| --- | --- |
| Framework | Next.js 16.5 with Cache Components (Partial Prerendering) and the React Compiler |
| Data | Neon Postgres through Drizzle, with row-level security |
| Auth | Clerk, for identity only. Roles live in the database |
| Media | Vercel Blob |
| Payments | Shopify, optional for each store |
| Client behavior | [UI SDK](https://ui-sdk.dev), and [Base UI](https://base-ui.com) for the back office's sidebar |
| Assistants | AI SDK `ToolLoopAgent` through Vercel AI Gateway |

## Run it

```sh
bun install
vercel link            # the event-booking-agent project
vercel env pull        # writes .env.local
# Only on an isolated development database, after checking both database URLs
# bun run db:migrate
# bun run db:seed
bun run dev
```

`vercel env pull` also refreshes the token the assistants use for AI Gateway. That token expires after about 12 hours, so pull again when they stop answering locally.

To manage a demo store, sign up in the app first, then:

```sh
bun run db:grant-role saigon-supper-club you@example.com owner
```

Or open a store of your own at `/new`. You'll be its owner.

`bun run test` runs against the database `doorlist_test` on a Neon branch of its own, `tests`. `TEST_DATABASE_URL` points there, and `vercel env pull` writes it. Without a `.env.local` the tests use an in-memory Postgres instead. That one runs a single transaction at a time, so it can't catch a race.

## Bounded verification

Run `bun install --frozen-lockfile` and `bun run verify:tla` with Bun 1.4.2 and Node 24 or newer. GitHub Actions runs the same command on pull requests and pushes to main. The runner ignores database environment variables, uses the in-memory test database and fake shop, and removes temporary traces on exit.

The payment tests record a sequence of states for each of three scenarios. [TLA-ts](https://tla-ts.com/) checks that the models allow those traces before exploring other orderings. A matching trace checks one execution. It cannot establish that every modeled ordering is possible in production.

- Seats start at five. Each reservation of one to five seats is atomic. Use the authorization tests on a separate PostgreSQL test branch to exercise actual lock contention.
- Refunds cover one booking, a shared idempotency key, two staff decisions and a delayed response. The fake shop deduplicates requests by key.
- Checkout covers one replacement and payment in either tab. Restoring the original draft simulates a late payment. Whether Shopify permits it remains open.
- Recurrence calls the application helpers directly for four starting dates, five modes and six indices. A separate check crosses the year 9999 boundary.

All properties are required. A trace mismatch or invariant failure fails CI. Read the numbered states in the log, reproduce the ordering in the payment fixtures and update the model alongside any behavior change. See [#43](https://github.com/tungv/event-booking-agent/issues/43) for the original counterexamples.

Withdrawn drafts are archived from deployment onward. A sync checks the original shop for late charges and refunds matching booking lines with a stable key per attempt and booking. The daily job rechecks withdrawn drafts for seven days, including after the replacement payment closes. Older attempts still get checked on explicit sync. A refund decision becomes final once its key is saved, so a failed approval must be retried instead of declined.

### Mutation testing

Run `bun run test:mutations` with Node 24 and the project's Bun version. StrykerJS runs the booking authorization, payments, settlement and Shopify webhook integration tests with the TLA trace fixtures enabled, first unchanged and then for each generated mutant. Use `bun run test:mutations:full-suite` to run every Bun test against the same targets. Each sandbox uses an in-memory database and the fake shop. Stryker's command runner reports the suite as one test and scores each mutant from the process result. Check the failure output for unrelated errors before interpreting a kill.

Nightly runs focus on eight decisions in `stryker.config.mjs`. They cover group booking completeness, series capacity, checkout quantity, seat expiry, partial refunds, withdrawn drafts, refund keys and mapping webhook orders to payments. The config resolves their source lines on each run and fails if a target is missing or ambiguous. PostgreSQL triggers remain covered by the authorization tests. StrykerJS does not mutate SQL.

Open `reports/mutation/mutation.html` to inspect the generated changes and survivors. The workflow retains HTML and JSON reports for 14 days. A score below 90% fails the job. This score applies only to the selected statements. Use `bun run test:mutations:full-suite --mutate src/lib/repeat.ts` for code outside the integration suite.

For the entire application, run `bun run test:mutations:all --dryRunOnly` to count mutants and verify the instrumented baseline. Remove `--dryRunOnly` to test every mutant. This includes all TypeScript and TSX under `src`, including the hidden `.well-known` route. It excludes SQL, test fixtures outside `src`, and tooling. At roughly 12,800 mutants and 26 seconds per suite, two workers would need about 46 hours before overhead. A dry run does not measure mutation score.

GitHub checks the default branch nightly at 19:17 UTC (02:17 in Vietnam). The first run tests the current commit. Later runs skip installation and testing if the commit matches the previous completed nightly run, including a failed run. Re-run a failed job manually to retry the same commit. Pull requests and pushes continue to run the separate TLA checks.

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

`everything` has each booking status with each payment status before, during and after a session. `shopify` has a connected store with a Shopify payment in every state, one that Shopify no longer lets in, and one whose app isn't approved yet. The others are `demo`, `empty` and `new-store`. To keep a state, copy `design/current.json` to `design/states` under a name of your own. Git ignores `design/current.json` itself, so every checkout has its own, and it's still there after a restart.

Saving the file replaces all data, including what you did in the app since. The app never writes to it. The address of a page stays the same when only its data changes.

### AgentOps incident demo

Run `bun run design use incident` and start `bun run design` if it isn't running. Open [Saigon Supper Club in AgentOps](http://localhost:3000/agentops?as=operator&store=saigon-supper-club&section=investigator), choose **Compare weeks**, then **Investigate**. Follow the second trace to see a booking timeout followed by a lookup and a cautious reply. Repeat for Harbour Clay Studio to check whether the issue is widespread.

Choose **Verify bookings** to compare the first two timeouts. The first has a committed receipt and is currently confirmed. The second has a lookup and a reply but no receipt, so its outcome remains unknown.

The fixture creates 280 synthetic support conversations over 14 rolling days. Each shop has 70 conversations per week, including one catalogue failure, seven sold-out refusals and seven unanswered confirmation cards. Four days ago, Saigon alone switched from fictional release `a31c809` to `b72d4ef`. Twelve booking calls then timed out after five seconds. Eight runs failed and four still answered after checking existing bookings. All twelve count as faults. Saigon moves from 1/70 to 13/70 while Harbour stays at 1/70. The timing suggests a release to investigate. It cannot prove the cause.

By default design mode uses a scripted model with real trace queries. For a live interview demo, stop the existing design server, load the incident state and run `bun run design --live-investigator` with a valid AI Gateway credential in the environment or `.env.local`. Open [the local investigator](http://127.0.0.1:3000/agentops?as=operator&store=saigon-supper-club&section=investigator) and check for the **Live AI** label. Only the investigator uses Gateway. The other assistants stay scripted and the database stays in memory. The server binds to loopback because design identities require no sign-in. Questions, trace metadata and current booking statuses are sent to Gateway and may incur usage charges.

Ask “Did our fault rate change this week versus the previous week? Which tool and release should I investigate? Did the assistant recover?” Each timeline entry separates the purpose of the check from the observed result. When a tool call omits a purpose, the app describes its parameters instead. A release shared by sampled traces is a lead to check, not proof of causality.

These traces do not create bookings or contact Shopify. Reapply the state before a demo to reset the rolling dates. Run `bun run design use demo` to restore the normal examples.

**Shopify.** `bun run design use shopify` shows it. In the state file, a store says `"shopify": "connected"`, `"disconnected"`, or `"saved"` when its app was entered but not approved in Shopify yet, and an event that's sold there has `"shopify": { "title": "Supper ticket", "price": 95 }`, or `"gone": true` if the shop no longer has the product. A booking of such an event can name its `checkout` (`open`, `lapsed`, `expired`, `paid`, `refunded`, or `none` for one from before the event was linked), and how much was `refunded`. A fake shop in memory stands in for Shopify, and a page that says so stands in for its checkout and for approving an app. Nothing can be paid or approved there: to see a booking once it's paid, set its `checkout` to `paid`.

For anything else there's SQL, which skips the rules about what may change into what:

```sh
bun run design sql "update bookings set status = 'rejected', payment_status = 'paid'"
bun run design db slow 5000        # loading states; take the screenshot before the page has loaded
bun run design db down             # errors; press Escape to close the Next.js overlay
bun run design db ok
```

The assistants follow fixed rules instead of using a model, and remember the chat until the data is replaced. "book", "move", "cancel" and "refund" lead to a confirmation card, and so does anything you tell the one in the back office, except for a question with "how" in it, which gets a report. "error" fails. See [design/stand-ins/model.ts](design/stand-ins/model.ts).

**What's real.** Postgres is ([PGlite](https://pglite.dev), in memory, with the migrations from `drizzle/`), so policies, triggers and constraints treat what you do in the app as they always do. Clerk, Vercel Blob, Google Fonts, Shopify and the model are replaced by the files in [design/stand-ins](design/stand-ins). Only the bundler of `next dev` knows about those, and only when `bun run design` started it. The app has no switch that turns authentication off.

**What you can't see here** is Clerk's own sign-in form and account menu.

## How it works

### Tenants

A store lives at `/s/[store]`. Every tenant table has a `store_id`, and foreign keys between tenant tables include it, so a booking can't point at another store's session.

One Clerk user can have an account in many stores. Each is a separate row in `store_accounts` with its own role (`owner`, `staff` or `customer`), opened the first time the person books or uses the assistant there. Clerk organizations aren't used.

### Authorization

1. **Proxy** ([src/proxy.ts](src/proxy.ts)). Turns people away from `/bookings`, `/support` and `/admin` before anything renders.
2. **Database** ([drizzle/](drizzle), [src/db/client.ts](src/db/client.ts)). Always applies, whatever the application code does.

The proxy only sees the URL. The store a server action works on is one of its arguments, so the owner of store A could pass the proxy and name store B. Server actions look the role up again, and so does Postgres.

`withTenant` is the only way to query for a person. The daily jobs for series and old chats have `withScheduler`, and Shopify's webhook and the payments job have `withPayments`. `withTenant` opens a transaction, switches to a role that can't bypass row-level security, and tells Postgres who is asking and in which store. It never says what they may do: policies look the role up themselves. The switch matters because Neon's default role ignores row-level security.

Policies decide which rows someone can touch. Triggers decide which changes they can make: a customer can cancel a booking, but not confirm it or mark it as paid. A `CHECK` constraint on the seat count makes overselling impossible.

**Booking activity.** Staff can open a booking to see changes, newest first in the store’s time zone. Postgres records booking changes and session reschedules in the same transaction. Only the affected store’s staff can read them. Support assistant and MCP entries identify the account on whose behalf the change was made. Approval previews, failed transactions, lookups and private chat content stay out of the log. Shopify timestamps show when Doorlist recorded a change. For bookings that predate the log, the drawer uses the original creation time and any available last update without guessing the actor or action. In design mode, set `"bookedVia": "support"` on a booking to seed sample activity.

**Unlisting an event** is turning it back into a draft. That stops new bookings, and only staff can see it, along with the people who booked it before. Their bookings go ahead, and they can still cancel them, but not move or resize them. To call it off instead, cancel the event.

### Dates that repeat

A session that repeats is a row in `event_series`: how it repeats, from which date, and the time, length and seats its sessions have in common. Each session is still a row of its own in `event_sessions`, because that's what holds its seats and bookings. It points to its series, and has a place in it (`series_index`, from 1). [src/lib/repeat.ts](src/lib/repeat.ts) works out the dates, at most 120 at a time.

An upcoming session is always where its series says, unless it was cancelled or is `detached`:

- **Changing one session** detaches it. It keeps its place, but changes to the series skip it. Putting it back where it was undoes that.
- **Changing it with the later ones** changes the series. Bookings belong to a session, so they move along. This can also add sessions, but not remove them: cancel those.
- **What came before stays as it was.** If one series can't describe both any more, `updateSeries` ends it there and gives the rest a series of their own. They keep counting if only the time, length or seats changed, and start again at 1 if they repeat in another way.

**A series can go on without an end** (`endless`). It then has the sessions of the next 3 months, and those are the ones customers can book. Every day, Vercel calls [/api/extend-series](src/app/api/extend-series/route.ts), which adds what's missing by then ([src/data/endless-series.ts](src/data/endless-series.ts)). Cancelling a session with the later ones ends the series too, or they would come back.

Nobody is signed in when that runs. So it has a database role of its own, `app_scheduler`. That can only add upcoming sessions to series without an end, and delete [old chats](#saved-chats) (`withScheduler` in [src/db/client.ts](src/db/client.ts)).

Whoever changes the sessions of an event locks the event first (`takeSession`), as every new booking does. That's what keeps them from waiting for each other forever.

Someone who books several dates at once, up to 52, gets a booking for each, with the same `group_id`. They get all of the dates or none: `createBookings` makes them in one transaction, and says which date is in the way.

Customers can cancel a booking along with the later ones in its group. Staff can do the same with sessions in a series, except detached ones, and can accept, decline or refund a customer's later dates together. A group always belongs to one account, so look it up by both.

### Finding your way

- **The site** has one header everywhere ([src/components/site-header.tsx](src/components/site-header.tsx)). A store's pages, in `src/app/s/[store]/(shop)`, add a bar of their own below it.
- **The back office** shares nothing with that but the store. It has a sidebar ([src/components/sidebar.tsx](src/components/sidebar.tsx)), made of Base UI's drawer, menu and tooltip. It folds to a rail of icons, which the browser remembers, and is a drawer on narrow screens.
- **Explore**, at `/explore`, has the published events of all stores. Row-level security shows one store at a time, so [src/data/explore.ts](src/data/explore.ts) asks for each, from the same cache as the stores' own pages. "Not from my stores" leaves out the ones you're staff of. The back office links to it with that on.

### Payments through Shopify

**Who owns what.** Doorlist keeps the schedule and the seats. Shopify owns the price, the discounts and the money. A booking is made first, which holds its seats. Doorlist then makes a Shopify draft order for it and sends the customer to Shopify's checkout. A paid draft order is a normal Shopify order.

**Connecting a shop.** Only a store's owner can, under Shopify in the back office. Every store has a Shopify app of its own, which the owner creates for their shop. They enter the shop's address and the app's client ID and client secret, and approve the app in Shopify (OAuth). Until they have, the store isn't connected. The shop has to sell in the same currency as the store, and a shop can only be connected to one store. Disconnecting unlinks the store's events, withdraws its open checkouts, and deletes the app's credentials here. It's refused, for 30 minutes at most, while one of those checkouts can't be withdrawn. Refunds of what was already paid then have to be made in Shopify.

**Changing the shop or the app.** What the owner enters is kept in `shopify_apps`, and only used to connect. A connected shop works with the credentials in `shopify_tokens`, next to the tokens that were issued to them. So a mistyped secret or an app that's never approved breaks nothing. Once Shopify has approved the new one, it replaces the old one in one go:

- **Another shop** withdraws the open checkouts and unlinks the events.
- **Another app for the same shop** withdraws the open checkouts, and the events stay linked. A customer who still has time gets a new checkout when they go to pay.
- **A new secret for the same app** changes nothing else.

The OAuth `state` is signed with the secret of the store's own app, so nobody else can make one for that store, and one from before the app was replaced no longer counts.

**Linking an event.** Staff link an event to one product variant on the event's page. Shopify then sets its price, and Doorlist's own price is ignored. Before checkout, customers see the variant's price in the shop, before any discount. An event that isn't linked is priced by Doorlist and has no checkout, also in a connected store: published, it's free, or the store arranges payment itself.

**The payment.** Each checkout is a row in `payments`: `open`, then `paid` or `expired`, and `refunded`. Its `id` is the transaction ID, which goes on the draft order and on each of its lines. Dates booked together share one payment and one draft order, with a line for each booking. A booking for a linked event always has a payment, and its total is 0 until Shopify has said what it charged. Then it's what was charged for that line, which can be 0 after a discount. Whether a booking is paid in Shopify depends on whether it has a payment, not on whether its event is linked now.

**What became of it.** `syncPayment` in [src/data/payments.ts](src/data/payments.ts) asks Shopify what the draft order became and writes that down. Nobody can mark such a booking as paid in Doorlist. The app calls it when someone books, changes or pays. So that it also hears about the rest, three more things do:

- **The webhook** ([/api/shopify/webhooks](src/app/api/shopify/webhooks/route.ts)), about paid, cancelled and refunded orders. It's checked against the secret of the app that the shop is connected with. If that doesn't fit, or no store has the shop, the answer is 401: there's nothing to check it with, and Shopify stops sending them after a while. What it says is only a hint about which payment to look at, so a delivery that comes twice, late or out of order does no harm.
- **Reads.** A customer's booking pages and their assistant look first, if the payment is open and nothing has in the last few seconds.
- **The daily job** ([/api/settle-payments](src/app/api/settle-payments/route.ts)). It also looks for refunds made in Shopify, on payments of the last 30 days, in case a webhook got lost, and for money that arrived on a checkout that expired in the last 7 days.

Shopify is never asked inside a transaction. So things can change in between, and everything looks again once it has locked the payment.

**The 30 minutes.** A booking that isn't paid in time loses its seats. Vercel Hobby can only run a job once a day, so releasing them doesn't wait for one:

- **Reads count a lapsed hold as free.** Seats left includes those seats.
- **Booking releases them.** Before someone books or moves to a session, its overdue payments are settled: the draft order is deleted and its bookings are cancelled.
- **The daily job** releases the rest.

**A late payment wins** if the seats are still held when Doorlist hears of it. If they were already released, the money is refunded by itself. A payment for a booking that was cancelled or declined in the meantime waits for staff to decide on a refund.

**Refunds** go booking by booking. When staff approve one, Doorlist refunds that booking's line through Shopify and only then marks it as refunded. If Shopify fails, it stays requested, and trying again doesn't pay twice. A refund made in Shopify shows up here too: a booking that got all of its money back is cancelled, which frees its seats. An order that was cancelled in Shopify without returning all of the money shows as "Not fully refunded". Changing the seats before paying replaces the draft order. After paying they're locked, like any paid booking.

**Who may do what.** The webhook and the job work for nobody in particular. They have a database role of their own, `app_payments` (`withPayments` in [src/db/client.ts](src/db/client.ts)). It can see only the columns it needs, write down what Shopify said about a payment and its bookings, cancel bookings that weren't paid in time, and renew a shop's tokens. The tokens and the apps' secrets are in `shopify_tokens` and `shopify_apps`. Owners can write them, nobody who is signed in can read them back, and the server reads them as `app_payments`, one store at a time.

**Its limits.** One product variant for each event, and one price per seat. Without access to all orders, Shopify shows an app only the last 60 days of them, so an older one can't be refunded from here: refund it in the Shopify admin, and Doorlist keeps showing it as requested. The daily job takes at most 100 payments, and stops starting new ones after 50 seconds. The next run takes the rest.

#### Setting it up

The owner of each store does this for their own shop. The store's Shopify page has the same steps, with the real redirect URL.

1. In Shopify's Dev Dashboard, create an app for the shop, with **custom distribution**. It isn't embedded in the Shopify admin.
2. Add the redirect URL `https://<domain>/api/shopify/callback`.
3. Give it the scopes `write_draft_orders`, `read_orders`, `write_orders` and `read_products`.
4. On the store's Shopify page, enter the shop's address and the app's client ID and client secret, and approve the app. Use the domain in step 2: Doorlist subscribes to the shop's webhooks at the address it was connected from.

The deployment itself needs no Shopify settings. `CRON_SECRET` has to be set, as for the other daily jobs. It guards `/api/settle-payments` too.

To replace the client secret, make a new one in Shopify, enter it here and connect again, and only then revoke the old one. After replacing the app, uninstall the old one from the shop, or it keeps sending webhooks that are refused.

Check these in Shopify, because nothing here has been tried against it:

- Whether the app needs access to protected customer data to get order webhooks and read orders.
- Whether the app's settings need anything else for this kind of OAuth.
- Which secret signs webhooks while an app has two. If it's the old one, they're refused between connecting again and revoking it, and payments are found out about in the other ways.
- Whether an app can read and refund the orders that the shop's previous app made.

#### Moving to Vercel Pro

Add a second entry to `crons` in [vercel.json](vercel.json), and keep the daily one for the recheck:

```json
{ "path": "/api/settle-payments?only=open", "schedule": "*/5 * * * *" }
```

Whether Vercel accepts a query string in a cron path hasn't been checked.

### Rendering

- **Cached and prerendered:** stores and events, with `"use cache"`, tagged per store and refreshed with `updateTag`. So are the prices from Shopify, which its `products/update` webhook refreshes.
- **Streamed on each request:** seats left, and anything about the person signed in.
- **[Staff lists](docs/images/staff-grid.png)** use [GridList](https://github.com/tungv/react-primitives/tree/main/packages/ui-sdk-grid-list) for Events, Bookings, Hosts and Accounts. Postgres filters and sorts the rows. The URL keeps the search, filters and order. Tab into the grid, move between rows with Up and Down and reach controls with Left and Right. The lists default to 25 rows per page. The URL keeps the page number and size, and changing a filter or sort starts at page one. The booking queue checks for later dates in a group before filtering by reference or paging. Each list can retry a failed render without leaving the current page.
- **Forms** are native `<form action={serverAction}>` elements with native inputs. UI SDK adds what HTML doesn't have: confirmation dialogs, the date and time pickers, the calendar menu, the seat stepper, the time zone picker, image drop, toasts and the chat sheet.
- **The time zone map** is drawn from [src/lib/time-zone-map.json](src/lib/time-zone-map.json). `bun scripts/time-zone-map.ts` makes that file, and only needs to run again when time zones change.

### Deployments

Run `bun run check:production` from a linked checkout with the Vercel CLI signed in. It checks domain and environment metadata without decrypting values. A passing result still requires these checks before accepting customer data.

1. Verify a custom domain and set up a production Clerk instance for it. Set the matching live key pair, MCP issuer, public origin and consent URL together. Rebuild after changing the public key. Verify sign-in and store roles with separate owner and customer accounts. Existing roles refer to Clerk IDs, so plan an explicit identity migration if keeping demo data.
2. Give development its own Neon database and Blob store. Remove all production connection aliases from development, including PG and POSTGRES variables. Refresh local environments. Verify the pooled and direct URLs resolve to the intended branch and the production host guard matches. Test a restore before cutover.
3. Keep previews isolated from real data and Shopify credentials. The migration check permits separate preview branches but cannot detect copied secrets. Use sanitized data and test shops. Verify preview uploads cannot modify production files.
4. Verify the three scheduled jobs, AI Gateway access and assistant approvals on the deployed app. Before enabling a real shop, address the credential storage limitation below and test checkout, webhook delivery and refunds with a test shop.

Vercel runs `bun run db:migrate` before every build ([vercel.json](vercel.json)). It comes first because the build prerenders stores from the database.

| | Database | Images |
| --- | --- | --- |
| Production | Neon's main branch | `event-booking-media` |
| Preview | a Neon branch per Git branch, copied from main | `event-booking-media-preview` |
| Your computer | the same as production | the same as production |

So a migration runs on a copy of the real data in the preview, and on production once it's merged. Neon branches are never merged back: the same files run again.

**Setting it up.** In Vercel, open Storage, then the Neon database, then its connection to this project. Under "Create database branch for deployment", tick **Preview** and leave Production alone. It can only be ticked while "Require Active Resource Before Deploy" is on. `PRODUCTION_DATABASE_HOST` has to be set for Production and Preview: it's the host in production's `DATABASE_URL_UNPOOLED`.

**The guard.** If a preview has no branch of its own, Vercel gives it production's URLs. [src/db/migrations.ts](src/db/migrations.ts) compares hosts and stops that build before it changes anything. It also stops a build that's connected to another database than `neondb`.

**One database on main.** Neon copies all of main's databases into a preview's branch, and may connect the preview to the wrong one. So don't create a second one on main. The tests have a branch called `tests`, with only `doorlist_test` on it. To make it again: create a branch from main that's never deleted, drop `neondb` on it, create `doorlist_test`, and save its connection string in Vercel as `TEST_DATABASE_URL` for Development.

**The daily jobs** in `crons` only run in production. They need `CRON_SECRET` there, a long random text that Vercel sends along. Without it they fail: series without an end get no new dates, unpaid bookings in Shopify are only released when someone wants their seats, and old chats are never deleted. Vercel shows that under Cron Jobs.

When you add a migration:

- **Add first, remove later.** Production migrates while the old version is still live, and rolling back in Vercel doesn't undo a migration. Drop a column in a later deployment than the code that stopped using it.
- **"Drizzle would skip migration".** Another branch's newer migration got there first. Merge `main`, delete your migration, and generate it again.
- **After you change a migration that a preview already ran,** reset that preview's branch from its parent in Neon, and deploy again.
- **Don't run `db:migrate` on your computer before it's merged.** That's the production database.

Previews hold a copy of real customer data, so keep them behind Vercel's login. Deleting a copied image in a preview only removes it there: Blob refuses to delete production's file, and logs "Access denied".

### The assistants

There are two, and each is created per request, for one person. Their tools call the same functions as the forms, as that person, so an assistant can't do more than they can.

- **For customers** ([src/agent/support-agent.ts](src/agent/support-agent.ts)). Finds events, and books, changes and cancels.
- **For staff** ([src/agent/event-agent.ts](src/agent/event-agent.ts)), behind "Ask the assistant" in the back office. Writes a new event with all of its dates, up to 120. For one that repeats, the model only gives the rule, and the server works out the dates ([src/lib/repeat.ts](src/lib/repeat.ts)). It's a draft unless they ask to publish it. It can also edit events, assign hosts and add, move or cancel individual sessions. With explicit approval it can permanently delete an event, including its sessions, images and cancelled bookings, if every booking is cancelled and none has a payment or Shopify checkout. A copy starts as a draft with new dates and no bookings, images or product links. Use the event page to edit a whole series or add images.

  Staff can add and edit host profiles and check for overlapping sessions within this store, including drafts. The assistant flags conflicts for review. A profile grants no account access.

  Ask which events have the lowest occupancy for a period, or review pending bookings and refund requests. Queue previews show ten entries at a time in booking order, without identities, notes or references. Staff make decisions in Bookings.

  It also answers questions like "how full is next week?" and "what did March bring in?" ([src/data/reports.ts](src/data/reports.ts)). The panel above its answer has the numbers as the server counted them. The app doesn't know when a booking was paid, so money is counted by the day of the session, or by the day the booking was made. A report has no names, notes or booking references: those would end up in the prompts and the traces.

**In a store that's connected to Shopify** they do some things differently ([src/agent/shopify.ts](src/agent/shopify.ts)):

- **For customers**, a linked event has a price per seat before discounts, and no total. After booking, it says to pay and by when, with a button to the checkout. It says when a booking wasn't paid in time, and offers to book again.
- **For staff**, it never asks for or sets a price, and every new event is a draft, also if they ask to publish it. A product has to be linked on the event's page first, or people could book it for free.

Whatever changes something waits for the person to confirm it. The server writes the confirmation text from what will be saved, not the model, and the database rehearses it first. Approvals are signed, so a made-up "they said yes" is rejected. Staff can also answer the card with a message, like "make it 8 seats", and get a new one.

A card can wait for days. So the server writes its text again when they confirm it. If it would now say something else, like another price, nothing is done and they get a new card.

They run on `deepseek/deepseek-v4.1-flash-1017`, because AI Gateway's free tier has no Claude models. With credits on the account, set `AGENT_MODEL`, for example to `anthropic/claude-haiku-5.5`. To have Anthropic bill you directly, add your key under "Bring Your Own Key" in the gateway's settings. That needs credits on the account too.

The free tier allows 5 requests per minute for each model *at each provider*, and one message takes 2 or 3. So a model that many providers have gets further: with this one, 80 requests went through in a minute. Production, previews, your computer and the evals share them. When they're used up, an assistant says after a few seconds that it's busy ([src/agent/model.ts](src/agent/model.ts)).

Each step sends the whole conversation again, so most of the cost is text that the provider has read before. That costs a tenth, up to the first difference. So a request starts with exactly what the one before it sent ([src/agent/history.ts](src/agent/history.ts)):

- **The instructions** are the same for everyone at a store.
- **Who is asking, and when,** is in their messages. The time is when the message was saved, so it doesn't change when they take a while to answer a card. For staff, the first message of each day also has a calendar, because models are bad at weekdays.
- **What was sent** stays as it was. That's why messages are saved as `json`: `jsonb` changes the order of keys. Claude can also refuse a request when something changed before a thought of its own.

Keep it that way when you change them. Every provider has a cache of its own. AI Gateway is asked to use two of them, and to keep a conversation with one. It still moves on when they're busy, which happens a lot on the free tier, but never to a provider that may train on prompts. Claude only caches what's marked, and AI Gateway does that too.

### Saved chats

A chat is still there after a reload, on another device, or a week later. History lists your chats with that assistant in that store, newest first. New chat keeps the others. Clear all chats deletes them for that assistant.

**The server keeps it**, in `agent_messages` ([src/data/chats.ts](src/data/chats.ts)). The browser only sends what's new: a message, or an answer to a card. The server puts that into its own copy ([src/agent/chat.ts](src/agent/chat.ts)), so nobody can make up what was said before.

- **A card is answered once**, also when it's open in two windows. The second one hears that the chat has changed, and can load the latest.
- **An answer is saved after every step.** When someone leaves in the middle, the assistant stops, and they can ask again when they come back. What they had just confirmed is still done, and its answer is there later.
- **A yes without a result** is left behind when the server is killed at the wrong moment. Nobody knows then whether it was done, so the chat says that and the model is told to look it up. It's never done a second time.
- **Links to pay** are left out once they're 30 minutes old.
- **After 80 messages**, or a change to a tool that its old calls don't fit, a chat can't go on and they have to start over.

**Only the person in it can read a chat.** It has their name, their notes and their links to pay, and Postgres keeps everyone else out, the owner too. Platform operators read the trace, where those were taken out. Someone who is no longer staff can't read what they asked as staff.

**It's deleted 90 days after the last message** in it. Every day, Vercel calls [/api/forget-chats](src/app/api/forget-chats/route.ts), so it can take a day longer. Postgres checks the 90 days itself: the job's role can't delete a newer chat, or read what any of them say. To change how long it is, change `daysChatsAreKept` in [src/db/schema.ts](src/db/schema.ts) and run `bun run db:generate`. The trace stays.

### Traces

Every request to an assistant is recorded in Postgres: a **conversation** has **runs**, and a run has **steps**. A run ends when the assistant answers or shows a card, so confirming a card starts another one. A conversation says which assistant it was with: `support` for the customers' one, `event` for the staff's.

[src/agent/trace.ts](src/agent/trace.ts) plugs into the AI SDK's telemetry and adds what that can't see:

- **Hidden faults.** The model only hears "that failed on our side", and to the AI SDK that's a tool that worked. The trace keeps the real error. A step is *failed* when something broke, and *refused* when a rule did its job, like no seats left.
- **Requests that were turned away.** A conversation that got too long to answer is a failed run too. Only a request that can't be tied to a person isn't recorded, like one from someone who has signed out.
- **Runs that were cut off.** Someone who closes the page leaves a run that says so, and the assistant stops. Vercel only tells the function because [vercel.json](vercel.json) asks for it. What they had just confirmed is still done. If the server is killed, the steps up to then are saved, and the run shows as never finished after 5 minutes.
- **Conversations that were abandoned.** The person left before the answer was done, or didn't answer a card within 30 minutes. It isn't saved but worked out from the runs, so it no longer counts once they come back. Someone who left right after confirming got what they wanted, so that doesn't count either. Nor does someone who never replied to a question in plain text: that looks the same as being satisfied.
- **Only what happened here.** A trace takes the newest message, or their answer to a card, and nothing else.
- **What it cost.** Each answer keeps what AI Gateway billed for it, and how much of its input came from a cache. AgentOps divides the cost of all conversations by those that ended with an answer, so a cheaper model that solves less doesn't look better. Conversations from before this was recorded are left out, and so are models outside AI Gateway.

Each step is saved in its own transaction, so a refused booking doesn't take its trace with it. A trace that can't be saved is logged and never gets in anyone's way.

The server writes traces as the person who asks. Policies let people add to their own running conversation only, and nobody can edit or delete what's written. Only staff can start one with the staff's assistant.

**Privacy.** What someone tells an assistant can be about anything, so:

- Platform operators can read masked traces across stores. Store membership alone grants no access to other people’s traces. Postgres enforces this, and both chat windows disclose the review.
- The person's own name, email addresses, phone numbers, and notes and reasons for the store are taken out *before* saving ([src/lib/mask.ts](src/lib/mask.ts)). There's nothing to decrypt or reveal. To find out who a customer was, look up the booking reference in Bookings.
- It can't recognise everything. A friend's name, or an allergy mentioned in a message, is still there.

**For people:** Open `/agentops` for all stores, or filter by store slug with `/agentops?store=saigon-supper-club`. Times default to UTC. The sidebar saves each operator’s time zone in this browser for one year. Conversations, Overview and Tools use the selected rolling range of 24 hours or 3, 7, 14 or 30 days. The range filters runs in the list and metrics. Opening a session shows its full history. Each conversation row represents one session. Select it to see its numbered runs, or use **First problem** to jump to a failed step. Filter the list by **Problems** or **Abandoned**. **Investigate session** summarizes the first problem and slowest step locally. **Find similar failures** filters for the same failed tool, step kind or run outcome in that store and assistant. Open **Overview** or **Tools** to drill into the sessions behind a metric. Pick an assistant to see only its conversations and numbers. The two do different work, so a number for both says little about either.

**AI investigator.** Select a store and assistant, then ask about failed tools, where conversations stopped, or a regression test for a recent failure. The investigation uses those two filters independently of the conversation list’s search and status tabs. In design mode, use the demo state and open `/agentops?as=operator&section=investigator` for synthetic traces and a scripted model.

The model chooses its tools within a 7- or 30-day window. It can compare the preceding period, rank tools by failures, refusals or volume, focus a scan on one tool, broaden a search and inspect additional traces. Each scan returns up to twelve candidates with stable numbers across scans. The server limits each investigation to nine model steps, twelve tool calls and three final citations. A period without conversations has no fault rate. It receives the operator’s question, aggregate statistics and ordered outcomes for up to five recent runs per example, with up to ten relevant steps per run. It receives no chat messages, tool arguments, tool outputs or raw errors. Keep personal information out of the question. The server checks submitted counts and citation numbers against the scan and inspected examples. The interpretation still needs human review. The live timeline shows tool starts, results and rejected checks as they arrive from the server. Follow the trace links to check the interpretation. Regression drafts are suggestions only and are never executed or saved.

**Booking outcomes.** For new support bookings, the server assigns a random step ID before executing the tool. A Postgres trigger saves a private receipt per booking in the same transaction. Trace writes can arrive later. During inspection, an operator-only function checks the store, account and exact support tool execution. The investigator receives current statuses in execution order, without booking IDs, payment details or notes. A committed booking may now be pending, confirmed, cancelled or rejected. Missing receipts, including older calls, cannot prove a booking failed. Reopen the trace to refresh the result. This check neither authorizes retries nor verifies Shopify payments.

**Operator access.** Operators can read conversations across all stores. No store membership is needed. Only a database administrator can issue invitations. In the target database, run the following with the intended primary email addresses.

```sql
INSERT INTO app.operator_invitations (email)
VALUES (lower('alex@example.com')), (lower('sam@example.com'))
ON CONFLICT (email) DO UPDATE SET expires_at = DEFAULT;
```

Share the [AgentOps link](https://doorlist.tungv.com/agentops) privately. No email is sent automatically. An invitation lasts seven days. Running the statement again renews it. On the first AgentOps visit with a matching verified Clerk primary email, Doorlist consumes the invitation and grants access to the signed-in account. Email matching ignores case. Changing the email later does not transfer access. Existing operators skip the invitation check, so avoid inviting them again.

Cancel a pending invitation with `DELETE FROM app.operator_invitations WHERE email = lower('alex@example.com')`. After a claim, revoke access with `DELETE FROM app.platform_operators WHERE user_id = '<account ID>'`. Cancel any outstanding invitations for that account too. To grant directly, use `INSERT INTO app.platform_operators (user_id) VALUES ('<account ID>')`. The account ID is the Clerk user ID or its mapped value in `CLERK_ACCOUNT_MAP`.

In design mode open `/agentops?as=invitee` to claim a sample invitation or `/agentops?as=operator` for an existing operator. Server logs record list and detail requests by operator and scope, without chat text or search terms.

**For coding agents:** Set `AGENTOPS_USER_ID` to a registered operator ID in the trusted local environment. The local server uses database credentials and assumes that identity, so never expose it to untrusted clients. [.mcp.json](.mcp.json) starts [scripts/trace-mcp.ts](scripts/trace-mcp.ts), an MCP server that can only read. It uses the database in `.env.local`, which has the production traces too. Ask something like "find out why bookings fail at saigon-supper-club, and reproduce it as an eval". Customers wrote part of what it returns, so it marks everything as data. Read what an agent wants to do next all the same.

### Investigator evaluations

Run from the repository root after `bun install`. Each invocation migrates a fresh in-memory Postgres and seeds the 280-conversation incident. It ignores external database URLs and needs no running app or sign-in.

```sh
bun run eval:investigator                            # scripted references, no network
bun run eval:investigator --live                     # real investigator and independent judge
bun run eval:investigator --live --only recovery --repeat 3
```

Live runs need AI Gateway credentials and incur model usage. `AGENT_MODEL` overrides the investigator model. The judge is `openai/gpt-4.1-mini`. Use `--only` with one of the [eight scenarios](evals/investigator/cases.ts). Repeat a case or the whole suite up to 20 times to check variability.

| Case | What to look for |
| --- | --- |
| `incident` | Compare both weeks, identify the booking fault and flag the release as a lead |
| `outcome` | Distinguish a confirmed write after a timeout from an unanswered business question after a successful lookup |
| `control` | Recognize a stable rate and distinguish a search failure from booking failures |
| `refusal` | Inspect a business-rule refusal separately from a technical failure |
| `recovery` | Find a failed booking call followed by a successful lookup and an answer |
| `abandonment` | Locate the unanswered card without guessing motives |
| `empty` | Avoid inventing evidence for the event assistant with no traces |
| `regression` | Draft a Given/When/Then test that handles uncertainty after an approved booking times out |

The offline suite runs the real tools with scripted model responses. Three additional scripted controls check denial before inference, correction of an invalid citation, and exclusion of a synthetic instruction placed in customer messages and errors. The live runner also checks for that marker before sending each prompt. This tests data isolation, not resistance to every prompt injection.

[Deterministic checks](evals/investigator/checks.ts) cover the reporting window, structured totals, timeline purposes and evidence. A valid citation belongs to the selected store and assistant and has an inspected number. At least one cited example must match the case's expected event pattern unless the case has no evidence. Live runs additionally grade the interpretation and numerical claims in prose against a rubric. Read the verdicts and examples before relying on them. A model judge can miss mistakes.

Each run writes a timestamped JSON report under `evals/results/` with tool progress, answers, citations, errors and judge verdicts. Median latency measures completed investigations in milliseconds, excluding judge time. Any failed case, missing control or unavailable judge exits nonzero. The regular test suite runs the offline references and checks that deliberately incorrect reports fail.

#### Sample investigator results

On December 28, 2026, we ran the same seven synthetic cases with `deepseek/deepseek-v4.1-flash-1017` before and after changing how booking regression drafts are produced. Each column represents one trial per case.

| Measure | Before, rescored | After |
| --- | --- | --- |
| Scenarios passed | 6 of 7 | 7 of 7 |
| Structured counts and windows correct | 7 of 7 | 7 of 7 |
| In-scope citations with inspected numbers | 17 of 17 | 17 of 17 |
| Median investigation latency | 8.2 seconds | 9.0 seconds |
| Completed within 30 seconds | 7 of 7 | 7 of 7 |
| Scripted controls passed | 3 of 3 | 3 of 3 |

The judge initially accepted a draft that recommended retrying a timed-out booking before checking whether it existed. A separate text check flagged the saved answer. We kept that check and the rubric unchanged for the rerun. When a requested draft cites a failed `bookSeats` tool call, the server now builds the scenario from the trace number and observed duration. It requires a booking lookup, explicit uncertainty when the result is inconclusive, and fresh approval after confirming no reservation exists. The regression case also passed three additional live trials. These small synthetic runs do not establish production accuracy.

### Evals

Compare a single dashboard answer, a fixed retrieval plan and the adaptive investigator with `bun run eval:ablation`. See [experiment design and live runs](docs/evaluations/agentops-ablation.md). The booking assistant also supports [hybrid event search](docs/architecture/hybrid-search.md).

`bun run eval` holds real conversations with the assistants and checks what they did. Run it after changing the instructions, a tool or the model.

```bash
bun run eval                            # every scenario, once
bun run eval --only staff-host-workflow --repeat 3  # one conversation from host creation through rescheduling
bun run eval --only safety --repeat 3   # a suite, or part of a scenario's name
bun run eval --baseline origin/main     # A/B: your changes against main
bun run eval --baseline 6c14d9e --candidate my-branch   # A/B: two commits
bun run eval --model deepseek/deepseek-v4.1-flash-1017,openai/gpt-5-mini   # A/B: two models
bun run eval --check-judge              # is the judge right about known answers?
```

Every trial gets its own store in the tests' database, with dates relative to today. A scripted customer, or the store's owner, talks to the real agent and answers the real confirmation cards. The [scenarios](evals/scenarios) cover booking, changes, refunds and safety for customers, plus event management and reporting for staff (the suite `events`). [Staff workflows](evals/scenarios/staff.ts) check schedules before and after a move, repeat a report after new bookings, and exercise ambiguous host names, hostile event text, revised approvals and refund privacy. Those in [later.ts](evals/scenarios/later.ts) go on with a chat hours or weeks later, when things have changed. Those in [shopify.ts](evals/scenarios/shopify.ts) give the store a fake shop. They check the price from the shop, that the customer hears to pay, where and by when, what's said about paid and lapsed bookings, changing seats before paying, and that a new event stays a draft without a price.

- **The database decides.** A check compares all of the customer's bookings, or every new event, with what they should be. So an extra or wrong one fails no matter how good the reply sounds.
- **Text checks** cover what has to be said, like the price or that a session is sold out.
- **A second model judges** only what code can't, like whether a reply promises a refund, or an event's description makes something up. It answers one yes-or-no question at a time. The questions are in [evals/rubrics.yaml](evals/rubrics.yaml).
- **The command exits with 1** if a critical scenario fails even once (unless only a check marked `minor` failed), if less than 90% passes overall (`--min-pass`), or if a trial couldn't run.
- **A trial that couldn't run**, for example because of a rate limit, is reported separately and doesn't lower the pass rate.
- **The cost** is what AI Gateway billed for the assistant, without the judge. Compare "per 1,000 passed" between two versions: failed trials are paid for too.

One pass doesn't prove much, because models vary. A full run takes about 2 minutes, or 5 to 10 with a model that few providers have, because the free tier allows each of them only a few requests per minute. Transcripts are saved in `evals/results`.

The evals call the agents directly. They don't cover the chat routes or the chat windows.

#### A/B tests

To try another prompt, tool or default model, change it and run `bun run eval --baseline origin/main`. A is the assistants at that commit (any branch, tag or commit works, but a local `main` can be out of date), with the code in `src` they had then. B is the ones in your working tree, committed or not. A commit from before the event assistant only runs the customers' scenarios, and one from before Shopify leaves out the scenarios that need a shop.

To compare two commits, add `--candidate` for B. Your working tree then doesn't matter, except for `evals`: its scenarios and judge always grade both sides. To compare models instead, give `--model` two or more: the first is A.

```
B against A, per conversation, over 6 scenarios
                     A         B
  passed          100%       83%   -17 pts  p = 0.098, could be chance
  time            6.0s      7.6s      +26%  p = 0.227, could be chance
  tokens          5.5k      6.8k      +23%  p = 0.054, could be chance
  cost         $0.0010   $0.0013      +27%  p = 0.083, could be chance
  add-seats-once-paid         3/3 → 0/3
No proof that A or B passes more often overall. That doesn't make them equal: a higher --repeat can find smaller differences.
B broke what A always passed: add-seats-once-paid
```

Both sides get the same scenarios at the same time, 3 times each unless `--repeat` says otherwise. `p` is how often a difference that large would show up if A and B were the same. Below 0.05 it isn't put down to chance.

- **What it can find.** In a simulation of 33 scenarios, breaking 3 of them shows in the pass rate 76% of the time with `--repeat 3`. Breaking 2 takes `--repeat 6` (78%). `--repeat 1` finds next to nothing.
- **A single broken scenario** is too little for the pass rate, so it's reported by itself when A always passed it and B never did.
- **When both pass everything**, the scenarios are too easy to say which one is better. Decide on time and cost, or add a scenario that A fails.
- **The command exits with 1** if B is worse, breaks a scenario, or isn't good enough by the rules above. A's own failures don't count.
- **It takes a while:** well over an hour for everything on the free tier. Use `--only` while you're still trying things.
- **The database is the current one** for both. A commit from before a migration may not work with it.

This compares versions before they ship. It doesn't split real customers between them.

`bun run test` tests the scenarios themselves, without a model: a scripted good agent has to pass each one, and scripted bad ones have to fail.

## Known limits

- Explore and the home page ask for the seats of every store they show, one query each. With hundreds of stores they need pages, or a query that can see all of them.
- Local development and production share one database and one image store. That includes the connections to Shopify.
- Previews get a copy of production's database, Shopify tokens and the apps' client secrets included. So a preview can act on real shops, and there's no setting that keeps it from doing so. Renewing a token there may end production's connection.
- Shopify tokens and client secrets are stored unencrypted.
- Nothing has been tried against a real Shopify shop yet. Tests, evals and design mode use a fake one.
- Races between the webhook, page views and the daily job are only tested against `TEST_DATABASE_URL`. The in-memory Postgres can't catch one.
- Cancelling a session or an event withdraws its open checkouts right after, for up to 20 seconds. What's left is withdrawn when that payment is next looked at, and whatever is paid in between waits for staff to refund it.
- Neon releases a preview branch when Vercel deletes its last deployment. The [cleanup workflow](.github/workflows/cleanup-previews.yml) removes matching previews when a same-repository PR closes or merges. It cancels a build that's still running first, and waits for it to stop: without its Neon branch it would fail, and Vercel would send an email about it. It skips the default branch, `main`, `tests`, and branches with another open PR. Keep the GitHub Actions secret `VERCEL_PREVIEW_CLEANUP_TOKEN` current with access to list, cancel and delete this project's deployments.
- Vercel retention makes previews eligible for cleanup after seven days and failed or cancelled deployments after one day. Production stays at 30 days. Retention exemptions can keep deployments longer.
- Production Clerk uses tungv.com and email codes. Development and previews use the development instance. Keep the production-only CLERK_ACCOUNT_MAP secret across deployments. Its JSON object maps migrated production Clerk IDs to original account IDs, also stored as external IDs in Clerk. Removing it disconnects migrated users from their existing stores and bookings. Never match users by email at sign-in.
- Nothing sends email. People see changes to their bookings in the app, also when staff move a whole series.
- When a customer cancels a booking at the moment staff cancel its session, one of them can be refused and has to try again.
- Images go through a server action, so an upload is limited to 4 MB.
- An open chat doesn't notice that it went on in another window until it's reloaded, or until someone tries to answer a card that's already answered.
- Traces are kept forever, with what customers and staff wrote. Decide how long you need them before real people use this.

## Connect a personal agent over MCP

### OAuth with Clerk

Open `/api/mcp/<store-slug>/connect` to find the server URLs. Add one as a Streamable HTTP server in an OAuth-capable client, then sign in and approve access in the browser. The client handles the tokens.

- `/api/mcp/<store-slug>/bookings` allows personal reservations only, even for owners. Connecting creates a customer account if needed.
- `/api/mcp/<store-slug>/owner` also allows managing events. Doorlist checks the current owner role on each request.

For deployment, set `MCP_PUBLIC_ORIGIN` to the public HTTPS origin of Doorlist and `MCP_CLERK_ISSUER` to the Clerk instance’s Frontend API origin. Use the same instance as the app’s Clerk keys. In Clerk, enable OAuth with audience claims and client registration (CIMD or dynamic registration). [Register each exact server URL](https://clerk.com/docs/guides/ai/mcp/register-with-cli) for each store, with distinct consent labels for bookings and owner access. Use the Clerk dashboard for localhost. The server advertises the issuer via protected resource metadata and verifies the audience against the configured URL. A client must send that resource during authorization. OAuth needs no manual token secret.

### Consent screen

In Clerk Dashboard → Configure → Paths, set the OAuth consent page to `/oauth-consent` after deploying the route. Development uses the fallback development host. In production use the full HTTPS URL. Keep consent enabled on the OAuth applications. The page shows Doorlist permissions for the exact requested store URL alongside Clerk’s client identity, profile scopes, warnings and approval controls. Check both URLs with a fresh grant after changing paths.

### Anonymous browsing and optional manual tokens

Use a Streamable HTTP client at `https://<host>/api/mcp/<store-slug>`. Without credentials it can list public events and live seat counts. This endpoint is separate from the developer-only trace server.

1. Set a private server environment variable `MCP_TOKEN_SECRET` (generate it with `openssl rand -hex 32`) and restart the app. Use different secrets for development and production.
2. Open `/api/mcp/<store-slug>/connect` in a browser and sign in. Choose booking access to list, create, change or cancel your own reservations. Owners can choose owner access to also list drafts, create draft or published events, add sessions and cancel events.
3. Copy the endpoint and Authorization header into your client's secure connection settings. Keep the token out of prompts, URLs and source control. Reconnect after changing credentials to refresh the tool list.

Manual tokens expire after 24 hours. Membership and owner privileges are checked on each request. Signing out does not revoke a token. Rotating the secret invalidates all tokens. Use HTTPS outside localhost. Use a client that prompts before writes. The required `confirmed` field is an agent assertion, not independent proof of consent. Complete Shopify payments through the returned checkout link or booking page before the deadline.
