import type { agentConversations, agentRuns, agentSteps } from "@/db/schema";

type Step = typeof agentSteps.$inferInsert;
type Rows = {
  conversations: (typeof agentConversations.$inferInsert)[];
  runs: (typeof agentRuns.$inferInsert)[];
  steps: Step[];
};

// Ten conversations per rolling day. The release reaches only the first shop.
// Keep each scenario in its own slot so IDs stay stable when the clock changes.
export function addIncident(
  rows: Rows,
  storeId: string,
  accountIds: string[],
  affected: boolean,
  now: number,
  idFor: (...parts: (string | number)[]) => string,
) {
  if (!accountIds.length) return;
  for (let day = 0; day < 14; day++) {
    for (let slot = 0; slot < 10; slot++) {
      const index = day * 10 + slot;
      const conversationId = idFor(storeId, "incident", index);
      const accountId = accountIds[index % accountIds.length];
      const deployed = affected && day < 4;
      const timeout = deployed && [0, 2, 5].includes(slot);
      const recovered = timeout && slot === 2;
      const searchFault = day % 7 === 5 && slot === 9;
      const release = deployed ? "b72d4ef" : "a31c809";
      const opened = now - (day * 24 + 1 + slot * 2.3) * 3600000;
      rows.conversations.push({
        storeId,
        accountId,
        id: conversationId,
        chatId: conversationId,
        createdAt: new Date(opened),
      });
      const call = idFor(conversationId, "bookSeats");
      const seats = affected && index === 0 ? 2 : 1 + (index % 3);
      const input = { seats };
      let clock = opened;
      function turn(
        status: "waiting" | "answered" | "failed" | "left",
        steps: Omit<Step, "startedAt" | "storeId" | "runId" | "position">[],
      ) {
        const runId = idFor(
          conversationId,
          clock === opened ? "request" : "confirmation",
        );
        const startedAt = new Date(clock);
        for (const [position, step] of steps.entries()) {
          rows.steps.push({
            ...step,
            storeId,
            runId,
            position,
            startedAt: new Date(clock),
          });
          clock += step.durationMs ?? 0;
        }
        rows.runs.push({
          storeId,
          id: runId,
          conversationId,
          status,
          model: "synthetic-support",
          release,
          startedAt,
          endedAt: new Date(clock),
          error: status === "failed" ? "Synthetic dependency timeout" : "",
        });
        clock += 14000;
      }
      const ask = (text: string) => ({
        kind: "customer" as const,
        output: { text },
      });
      const answer = (text: string) => ({
        kind: "model" as const,
        durationMs: 620 + (index % 130),
        output: { text },
        inputTokens: 850,
        outputTokens: 38,
      });
      const lookup = {
        kind: "tool" as const,
        tool: "listMyBookings",
        durationMs: 85,
        output: { bookings: [] },
      };
      if (slot === 9) {
        turn(searchFault ? "failed" : "answered", [
          ask("What events are coming up?"),
          {
            kind: "tool",
            tool: "searchEvents",
            durationMs: searchFault ? 3000 : 140,
            status: searchFault ? "failed" : "ok",
            error: searchFault ? "Synthetic catalogue timeout" : "",
            output: searchFault ? null : { events: [] },
          },
          ...(searchFault ? [] : [answer("I found no upcoming events.")]),
        ]);
        continue;
      }
      if (slot === 7 || slot === 8) {
        turn("answered", [
          ask("Do I have any bookings?"),
          lookup,
          answer("You have no current bookings."),
        ]);
        continue;
      }
      const request = ask(
        `Can I book ${seats} ${seats === 1 ? "seat" : "seats"} for Saturday?`,
      );
      const card = {
        kind: "card" as const,
        tool: "bookSeats",
        toolCallId: call,
        input,
        durationMs: 110,
      };
      if (slot === 4) {
        turn("answered", [
          request,
          { ...card, status: "refused", error: "There are no seats left." },
          answer("That session is full. Would you like a different date?"),
        ]);
        continue;
      }
      turn("waiting", [
        request,
        { ...card, output: { summary: `Reserve ${seats} for Saturday` } },
      ]);
      if (slot === 6) continue;
      const booking = {
        id: idFor(conversationId, "execution"),
        kind: "tool" as const,
        tool: "bookSeats",
        toolCallId: call,
        input,
      };
      turn(timeout && !recovered ? "failed" : "answered", [
        {
          kind: "customer",
          tool: "bookSeats",
          toolCallId: call,
          output: { approved: true },
        },
        ...(timeout
          ? [
              {
                ...booking,
                status: "failed" as const,
                durationMs: 5000,
                error:
                  "Synthetic timeout waiting for booking confirmation (5,000 ms)",
              },
            ]
          : [
              {
                ...booking,
                durationMs: 180,
                output: { bookings: [{ reference: `DEMO-${index}` }] },
              },
            ]),
        ...(recovered
          ? [
              lookup,
              answer(
                "I couldn't confirm the booking. I checked your bookings and no reservation is listed. Please check again before trying to book.",
              ),
            ]
          : timeout
            ? []
            : [answer("Your booking is confirmed.")]),
      ]);
    }
  }
}
