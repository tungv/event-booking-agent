# Contributing to Doorlist

Read the [architecture and authorization model](README.md#how-it-works) and [project rules](AGENTS.md) before editing. Start a focused branch from the latest `main`.

## Run locally without credentials

Install [Bun](https://bun.sh/), then run these commands from the repository root.

```sh
bun install
bun run design
```

Open the URL printed by the server. Design mode uses disposable data, fake Shopify and scripted assistants. Run `bun run design pages` to find a screen. For AgentOps, run `bun run design use incident` in another terminal and follow the [incident walkthrough](README.md#agentops-incident-demo). Restore the examples with `bun run design use demo`. Leave personal fixture changes out of your PR.

**The linked Vercel development environment uses production data and media.** You can contribute without deployment access. Skip the linked setup unless you have authorized access. Never run an unmerged migration against that database. Keep credentials, private chats and real customer data out of commits, screenshots and evaluation fixtures.

## Make the change

- Read the relevant installed Next.js guide under `node_modules/next/dist/docs/`. This project uses Next.js 16.5.
- Derive store identity from the authenticated session. Use the scoped database helpers in [the database client](src/db/client.ts). Enforce permissions in Postgres and cover them in [authorization tests](tests/authorization.test.ts).
- Generate additive schema changes with `bun run db:generate`. Use `bun run db:generate --custom` for triggers. The old app must keep working while Vercel migrates. Tests apply migrations to their own database.
- Preserve saved assistant calls by making new input fields optional. Wrap tools in `attempt` and throw `DomainError` on a refused operation so traces reflect the outcome.

## Verify and open a pull request

```sh
bun run lint
bun run typecheck
bun run test
```

Without `.env.local`, tests use in-memory Postgres. It serializes transactions, so ask a maintainer to verify concurrency changes on the dedicated test branch.

- For Investigator changes, run `bun run eval:investigator`. This checks scripted references. [Live evaluations](README.md#investigator-evaluations) require AI Gateway credentials and incur usage charges.
- For assistant instructions, tools or model changes, also run `bun run eval`. Inspect failing transcripts before changing expectations.
- With an authorized environment, run `bun run build` and open changed pages under `bun run dev` to catch prerendering errors.

Open a PR against `main`. Describe the user problem, the behavior before and after, and how to reproduce it. Include screenshots for UI changes, flag migration risks and list checks run or skipped. If credentials or deployment permissions block a check, name it so a maintainer can verify it before merging.
