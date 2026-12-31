# Doorlist AgentOps reviewer guide

**Start with design mode** for a repeatable booking incident with no credentials. Use production to explore live data or dev mode to run the full app with real services.

## Outstanding features

### AI agents

- [Customer and staff assistants](highlights/assistants.md) — Follow a booking from approval to a database write.
- [Guardrails and AI safety](highlights/guardrails.md) — Test chat input validation, off-topic requests, usage limits and approval cards, then investigate a timeout that may have reserved seats.
- [Detect hidden failures](highlights/hidden-failures.md) — Find booking timeouts even when the assistant replied.
- [Follow an investigation](highlights/investigator.md) — See how the agent chooses tools, cites traces and corrects an invalid reference.
- [Verify booking outcomes](highlights/booking-outcomes.md) — Compare a confirmed reservation with an uncertain result after the same timeout.
- [Turn an incident into a regression test](highlights/regression-tests.md) — Review the safeguards against duplicate bookings.

### Evaluation and reliability

- [Eval harness and lab tests](highlights/eval-harness.md) — Check what changed in the database as well as what the agent said.
- [Field tests](highlights/field-tests.md) — See how a production scheduling failure became a repeatable test.
- [A/B testing](highlights/ab-testing.md) — Compare quality, latency and cost across 306 conversations.

### Architecture and UX

- [Database diagram](highlights/database.md) — Trace a tool execution to a booking within one store.
- [Row-level security](highlights/row-level-security.md) — See why knowing another customer’s booking ID cannot authorize a cancellation.
- [Shopify integration](highlights/shopify.md) — Follow seat holds, payments and late checkout events.
- [React and Next.js structure](highlights/react-next.md) — See how cached events and live availability share a page.
- [Grid list UX](highlights/grid-list.md) — Try keyboard navigation, pagination and error recovery.
- [State management](highlights/state-management.md) — See what belongs in the URL, React and Postgres.

### Limitations and future expansion

[Explore the proposed improvements](highlights/roadmap.md) or follow the [GitHub roadmap and seven sub-issues](https://github.com/tungv/event-booking-agent/issues/71). Start with what a verified booking can prove and where an operator still needs to check the evidence.

## Production

1. Open [AgentOps](https://doorlist.tungv.com/agentops) and sign in with your invited, verified primary email. Invitations expire after seven days. If you see a missing page, check the email or request operator access.
2. Choose a store and the **Customer** assistant. Open [Overview](https://doorlist.tungv.com/agentops?section=overview) → **With problems** to inspect a conversation, or [Tools](https://doorlist.tungv.com/agentops?section=tools) to compare failures and refusals.
3. Open [AI investigator](https://doorlist.tungv.com/agentops?section=investigator), select **Compare weeks**, then **Investigate**. Follow the timeline and open a cited trace. Live results vary. Keep personal details out of questions.

[Doorlist](https://doorlist.tungv.com/) · [Operator manual](https://doorlist.tungv.com/agentops/docs) · [Public privacy policy](https://doorlist.tungv.com/agentops/privacy)

## Local setup

Use Node.js 24+ and Bun 1.4.2. From the [repository](https://github.com/tungv/event-booking-agent) root, run `bun install --frozen-lockfile`. Run one mode at a time.

### Design mode

```sh
bun run design use incident
bun run design
```

Open the [local investigator](http://localhost:3000/agentops?as=operator&store=saigon-supper-club&agent=support&section=investigator). Select a preset, then **Investigate**.

- **Compare weeks** shows 13 of 70 conversations with faults, up from 1 of 70.
- **Verify bookings** shows a confirmed booking despite a timeout in trace #1. Trace #2 ended with a reply, but the booking outcome is unknown.

The default model is scripted. Queries run against synthetic data in memory. To try live AI with a Gateway credential, stop the server, run `bun run design --live-investigator` and open the [loopback investigator](http://127.0.0.1:3000/agentops?as=operator&store=saigon-supper-club&agent=support&section=investigator). Look for **Live AI**. Usage may incur charges.

### Dev mode

Requires the Vercel CLI, access to the `event-booking-agent` project and operator access in the development database.

```sh
vercel link
vercel env pull .env.local
```

**Check both `DATABASE_URL` and `DATABASE_URL_UNPOOLED` before starting.** They must point to the same isolated development database. Pulled settings may point to production. For a fresh isolated database only, run `bun run db:migrate` followed by `bun run db:seed`.

Run `bun run dev`, open [local AgentOps](http://localhost:3000/agentops) and sign in. The demo stores do not include the synthetic incident. Use design mode for that walkthrough.
