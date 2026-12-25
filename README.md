# Doorlist

A multi-tenant event booking platform, built to learn current Next.js patterns. Each store has its own events, hosts, bookings and accounts. Customers book seats and manage their bookings themselves, or ask an AI assistant to do it. Staff run everything from a back office, where another assistant turns a description into a new event and answers questions about how things are going.

It isn't a production app. No payment is taken: "approve payment" and "approve refund" only record a decision.

Live: https://event-booking-agent.vercel.app

## Stack

| Concern | Choice |
| --- | --- |
| Framework | Next.js 16.5 with Cache Components (Partial Prerendering) and the React Compiler |
| Data | Neon Postgres through Drizzle, with row-level security |
| Auth | Clerk, for identity only. Roles live in the database |
| Media | Vercel Blob |
| Client behavior | [UI SDK](https://ui-sdk.dev), and [Base UI](https://base-ui.com) for the back office's sidebar |
| Assistants | AI SDK `ToolLoopAgent` through Vercel AI Gateway |

## Run it

```sh
bun install
vercel link            # the event-booking-agent project
vercel env pull        # writes .env.local
bun run db:migrate
bun run db:seed        # two demo stores; skips the ones that exist
bun run dev
```

`vercel env pull` also refreshes the token the assistants use for AI Gateway. That token expires after about 12 hours, so pull again when they stop answering locally.

To manage a demo store, sign up in the app first, then:

```sh
bun run db:grant-role saigon-supper-club you@example.com owner
```

Or open a store of your own at `/new`. You'll be its owner.

`bun run test` runs against the database `doorlist_test` on a Neon branch of its own, `tests`. `TEST_DATABASE_URL` points there, and `vercel env pull` writes it. Without a `.env.local` the tests use an in-memory Postgres instead. That one runs a single transaction at a time, so it can't catch a race.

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

The assistants follow fixed rules instead of using a model. "book", "move", "cancel" and "refund" lead to a confirmation card, and so does anything you tell the one in the back office, except for a question with "how" in it, which gets a report. "error" fails. See [design/stand-ins/model.ts](design/stand-ins/model.ts).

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

`withTenant` is the only way to query, except for one daily job. It opens a transaction, switches to a role that can't bypass row-level security, and tells Postgres who is asking and in which store. It never says what they may do: policies look the role up themselves. The switch matters because Neon's default role ignores row-level security.

Policies decide which rows someone can touch. Triggers decide which changes they can make: a customer can cancel a booking, but not confirm it or mark it as paid. A `CHECK` constraint on the seat count makes overselling impossible.

**Unlisting an event** is turning it back into a draft. That stops new bookings, and only staff can see it, along with the people who booked it before. Their bookings go ahead, and they can still cancel them, but not move or resize them. To call it off instead, cancel the event.

### Dates that repeat

A session that repeats is a row in `event_series`: how it repeats, from which date, and the time, length and seats its sessions have in common. Each session is still a row of its own in `event_sessions`, because that's what holds its seats and bookings. It points to its series, and has a place in it (`series_index`, from 1). [src/lib/repeat.ts](src/lib/repeat.ts) works out the dates, at most 120 at a time.

An upcoming session is always where its series says, unless it was cancelled or is `detached`:

- **Changing one session** detaches it. It keeps its place, but changes to the series skip it. Putting it back where it was undoes that.
- **Changing it with the later ones** changes the series. Bookings belong to a session, so they move along. This can also add sessions, but not remove them: cancel those.
- **What came before stays as it was.** If one series can't describe both any more, `updateSeries` ends it there and gives the rest a series of their own. They keep counting if only the time, length or seats changed, and start again at 1 if they repeat in another way.

**A series can go on without an end** (`endless`). It then has the sessions of the next 3 months, and those are the ones customers can book. Every day, Vercel calls [/api/extend-series](src/app/api/extend-series/route.ts), which adds what's missing by then ([src/data/endless-series.ts](src/data/endless-series.ts)). Cancelling a session with the later ones ends the series too, or they would come back.

Nobody is signed in when that runs. So it has a database role of its own, `app_scheduler`, which can only add upcoming sessions to series without an end (`withScheduler` in [src/db/client.ts](src/db/client.ts)).

Whoever changes the sessions of an event locks the event first (`takeSession`), as every new booking does. That's what keeps them from waiting for each other forever.

Someone who books several dates at once, up to 52, gets a booking for each, with the same `group_id`. They get all of the dates or none: `createBookings` makes them in one transaction, and says which date is in the way.

Customers can cancel a booking along with the later ones in its group. Staff can do the same with sessions in a series, except detached ones, and can accept, decline or refund a customer's later dates together. A group always belongs to one account, so look it up by both.

### Finding your way

- **The site** has one header everywhere ([src/components/site-header.tsx](src/components/site-header.tsx)). A store's pages, in `src/app/s/[store]/(shop)`, add a bar of their own below it.
- **The back office** shares nothing with that but the store. It has a sidebar ([src/components/sidebar.tsx](src/components/sidebar.tsx)), made of Base UI's drawer, menu and tooltip. It folds to a rail of icons, which the browser remembers, and is a drawer on narrow screens.
- **Explore**, at `/explore`, has the published events of all stores. Row-level security shows one store at a time, so [src/data/explore.ts](src/data/explore.ts) asks for each, from the same cache as the stores' own pages. "Not from my stores" leaves out the ones you're staff of. The back office links to it with that on.

### Rendering

- **Cached and prerendered:** stores and events, with `"use cache"`, tagged per store and refreshed with `updateTag`.
- **Streamed on each request:** seats left, and anything about the person signed in.
- **Forms** are native `<form action={serverAction}>` elements with native inputs. UI SDK adds what HTML doesn't have: confirmation dialogs, the date and time pickers, the calendar menu, the seat stepper, the time zone picker, image drop, toasts and the chat sheet.
- **The time zone map** is drawn from [src/lib/time-zone-map.json](src/lib/time-zone-map.json). `bun scripts/time-zone-map.ts` makes that file, and only needs to run again when time zones change.

### Deployments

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

**The daily job** in `crons` only runs in production. It needs `CRON_SECRET` there, a long random text that Vercel sends along. Without it the job fails, and series without an end get no new dates. Vercel shows that under Cron Jobs.

When you add a migration:

- **Add first, remove later.** Production migrates while the old version is still live, and rolling back in Vercel doesn't undo a migration. Drop a column in a later deployment than the code that stopped using it.
- **"Drizzle would skip migration".** Another branch's newer migration got there first. Merge `main`, delete your migration, and generate it again.
- **After you change a migration that a preview already ran,** reset that preview's branch from its parent in Neon, and deploy again.
- **Don't run `db:migrate` on your computer before it's merged.** That's the production database.

Previews hold a copy of real customer data, so keep them behind Vercel's login. Deleting a copied image in a preview only removes it there: Blob refuses to delete production's file, and logs "Access denied".

### The assistants

There are two, and each is created per request, for one person. Their tools call the same functions as the forms, as that person, so an assistant can't do more than they can.

- **For customers** ([src/agent/support-agent.ts](src/agent/support-agent.ts)). Finds events, and books, changes and cancels.
- **For staff** ([src/agent/event-agent.ts](src/agent/event-agent.ts)), behind "Ask the assistant" in the back office. Writes a new event with all of its dates, up to 120. For one that repeats, the model only gives the rule, and the server works out the dates ([src/lib/repeat.ts](src/lib/repeat.ts)). It's a draft unless they ask to publish it. It can only create events: changing one, and adding images, happens on the event's page.

  It also answers questions like "how full is next week?" and "what did March bring in?" ([src/data/reports.ts](src/data/reports.ts)). The panel above its answer has the numbers as the server counted them. The app doesn't know when a booking was paid, so money is counted by the day of the session, or by the day the booking was made. A report has no names, notes or booking references: those would end up in the prompts and the traces.

Whatever changes something waits for the person to confirm it. The server writes the confirmation text from what will be saved, not the model, and the database rehearses it first. Approvals are signed, so a made-up "they said yes" is rejected. Staff can also answer the card with a message, like "make it 8 seats", and get a new one.

They run on `deepseek/deepseek-v4.1-flash-1017`, because AI Gateway's free tier has no Claude models. With credits on the account, set `AGENT_MODEL`, for example to `anthropic/claude-haiku-5.5`. To have Anthropic bill you directly, add your key under "Bring Your Own Key" in the gateway's settings. That needs credits on the account too.

The free tier allows 5 requests per minute for each model *at each provider*, and one message takes 2 or 3. So a model that many providers have gets further: with this one, 80 requests went through in a minute. Production, previews, your computer and the evals share them. When they're used up, an assistant says after a few seconds that it's busy ([src/agent/model.ts](src/agent/model.ts)).

Each step sends the whole conversation again, so most of the cost is text that the provider has read before. That costs a tenth, up to the first difference. So a request starts with exactly what the one before it sent ([src/agent/history.ts](src/agent/history.ts)):

- **The instructions** are the same for everyone at a store.
- **Who is asking, and when,** is in their messages. The server stamps its answer with the time of the message, and the browser sends that back with the history. So the time doesn't change when they take a while to answer a card.
- **What was sent** stays as it was. Claude can also refuse a request when something changed before a thought of its own.

Keep it that way when you change them. Every provider has a cache of its own. AI Gateway is asked to use two of them, and to keep a conversation with one. It still moves on when they're busy, which happens a lot on the free tier, but never to a provider that may train on prompts. Claude only caches what's marked, and AI Gateway does that too.

### Traces

Every request to an assistant is recorded in Postgres: a **conversation** has **runs**, and a run has **steps**. A run ends when the assistant answers or shows a card, so confirming a card starts another one. A conversation says which assistant it was with: `support` for the customers' one, `event` for the staff's.

[src/agent/trace.ts](src/agent/trace.ts) plugs into the AI SDK's telemetry and adds what that can't see:

- **Hidden faults.** The model only hears "that failed on our side", and to the AI SDK that's a tool that worked. The trace keeps the real error. A step is *failed* when something broke, and *refused* when a rule did its job, like no seats left.
- **Requests that were turned away.** A conversation that got too long to answer is a failed run too. Only a request that can't be tied to a person isn't recorded, like one from someone who has signed out.
- **Runs that were cut off.** Someone who closes the page leaves a run that says so, and the assistant stops. Vercel only tells the function because [vercel.json](vercel.json) asks for it. What they had just confirmed is still done. If the server is killed, the steps up to then are saved, and the run shows as never finished after 5 minutes.
- **Conversations that were abandoned.** The person left before the answer was done, or didn't answer a card within 30 minutes. It isn't saved but worked out from the runs, so it no longer counts once they come back. Someone who left right after confirming got what they wanted, so that doesn't count either. Nor does someone who never replied to a question in plain text: that looks the same as being satisfied.
- **Only what happened here.** The browser sends the whole history with each request and could have changed it. A trace takes the newest message from it, or their answer to a card, and nothing else.
- **What it cost.** Each answer keeps what AI Gateway billed for it, and how much of its input came from a cache. AgentOps divides the cost of all conversations by those that ended with an answer, so a cheaper model that solves less doesn't look better. Conversations from before this was recorded are left out, and so are models outside AI Gateway.

Each step is saved in its own transaction, so a refused booking doesn't take its trace with it. A trace that can't be saved is logged and never gets in anyone's way.

The server writes traces as the person who asks. Policies let people add to their own running conversation only, and nobody can edit or delete what's written. Only staff can start one with the staff's assistant.

**Privacy.** What someone tells an assistant can be about anything, so:

- Only a store's owners can read its traces, and staff can't read each other's. Postgres decides that, not the page. Both chat windows say that the owner can read along.
- The person's own name, email addresses, phone numbers, and notes and reasons for the store are taken out *before* saving ([src/lib/mask.ts](src/lib/mask.ts)). There's nothing to decrypt or reveal. To find out who a customer was, look up the booking reference in Bookings.
- It can't recognise everything. A friend's name, or an allergy mentioned in a message, is still there.

**For people:** AgentOps in the back office, at `/s/[store]/admin/agent`. It lists all conversations, those with a problem, or the abandoned ones. Pick an assistant to see only its conversations and numbers. The two do different work, so a number for both says little about either.

**For coding agents:** [.mcp.json](.mcp.json) starts [scripts/trace-mcp.ts](scripts/trace-mcp.ts), an MCP server that can only read. It uses the database in `.env.local`, which has the production traces too. Ask something like "find out why bookings fail at saigon-supper-club, and reproduce it as an eval". Customers wrote part of what it returns, so it marks everything as data. Read what an agent wants to do next all the same.

### Evals

`bun run eval` holds real conversations with the assistants and checks what they did. Run it after changing the instructions, a tool or the model.

```bash
bun run eval                            # every scenario, once
bun run eval --only safety --repeat 3   # a suite, or part of a scenario's name
bun run eval --baseline origin/main     # A/B: your changes against main
bun run eval --baseline 6c14d9e --candidate my-branch   # A/B: two commits
bun run eval --model deepseek/deepseek-v4.1-flash-1017,openai/gpt-5-mini   # A/B: two models
bun run eval --check-judge              # is the judge right about known answers?
```

Every trial gets its own store in the tests' database, with dates relative to today. A scripted customer, or the store's owner, talks to the real agent and answers the real confirmation cards. Scenarios are in [evals/scenarios](evals/scenarios): booking, changes and refunds, and safety for the customers' assistant, and events and reports for the one for staff (the suite `events`).

- **The database decides.** A check compares all of the customer's bookings, or every new event, with what they should be. So an extra or wrong one fails no matter how good the reply sounds.
- **Text checks** cover what has to be said, like the price or that a session is sold out.
- **A second model judges** only what code can't, like whether a reply promises a refund, or an event's description makes something up. It answers one yes-or-no question at a time. The questions are in [evals/rubrics.yaml](evals/rubrics.yaml).
- **The command exits with 1** if a critical scenario fails even once (unless only a check marked `minor` failed), if less than 90% passes overall (`--min-pass`), or if a trial couldn't run.
- **A trial that couldn't run**, for example because of a rate limit, is reported separately and doesn't lower the pass rate.
- **The cost** is what AI Gateway billed for the assistant, without the judge. Compare "per 1,000 passed" between two versions: failed trials are paid for too.

One pass doesn't prove much, because models vary. A full run takes about 2 minutes, or 5 to 10 with a model that few providers have, because the free tier allows each of them only a few requests per minute. Transcripts are saved in `evals/results`.

The evals call the agents directly. They don't cover the chat routes or the chat windows.

#### A/B tests

To try another prompt, tool or default model, change it and run `bun run eval --baseline origin/main`. A is the assistants at that commit (any branch, tag or commit works, but a local `main` can be out of date), with the code in `src` they had then. B is the ones in your working tree, committed or not. A commit from before the event assistant only runs the customers' scenarios.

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

- **What it can find.** In a simulation of all 33 scenarios, breaking 3 of them shows in the pass rate 76% of the time with `--repeat 3`. Breaking 2 takes `--repeat 6` (78%). `--repeat 1` finds next to nothing.
- **A single broken scenario** is too little for the pass rate, so it's reported by itself when A always passed it and B never did.
- **When both pass everything**, the scenarios are too easy to say which one is better. Decide on time and cost, or add a scenario that A fails.
- **The command exits with 1** if B is worse, breaks a scenario, or isn't good enough by the rules above. A's own failures don't count.
- **It takes a while:** well over an hour for everything on the free tier. Use `--only` while you're still trying things.
- **The database is the current one** for both. A commit from before a migration may not work with it.

This compares versions before they ship. It doesn't split real customers between them.

`bun run test` tests the scenarios themselves, without a model: a scripted good agent has to pass each one, and scripted bad ones have to fail.

## Known limits

- Explore and the home page ask for the seats of every store they show, one query each. With hundreds of stores they need pages, or a query that can see all of them.
- Local development and production share one database and one image store.
- Neon deletes a preview's branch when its last deployment in Vercel is deleted, not when the pull request is merged. The Free plan has room for 10 branches, including `main` and `tests`, so delete old ones by hand.
- Clerk runs on development keys. Production keys need a domain of your own.
- Nothing sends email. People see changes to their bookings in the app, also when staff move a whole series.
- When a customer cancels a booking at the moment staff cancel its session, one of them can be refused and has to try again.
- Images go through a server action, so an upload is limited to 4 MB.
- Reloading the page starts a new conversation. The old one is only in the traces.
- Traces are kept forever, with what customers and staff wrote. Decide how long you need them before real people use this.
