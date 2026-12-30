"use client";

import Link from "next/link";
import { twMerge } from "tailwind-merge";
import { changeIn } from "@/agent/change";
import type { EventMessage } from "@/agent/event-agent";
import { buttonStyles } from "@/components/button";
import { panelStyles } from "@/components/styles";
import {
  ApprovalCard,
  ChatPanel,
  ChatTrigger,
  Conversation,
  Progress,
  Said,
  useChatLink,
} from "./chat";

const suggestions = [
  "What needs my attention today?",
  "Which events need more bookings?",
  "A two-hour class next Saturday at 2 pm",
  "Add a new host",
];

/**
 * Turns a description into a new event, and answers questions about how things
 * are going. For staff, in the back office.
 */
export function EventAssistant({ slug }: { slug: string }) {
  return (
    <ChatPanel
      trigger={<ChatTrigger>Ask the assistant</ChatTrigger>}
      title="Event assistant"
      description="Manage events and hosts, check performance or review bookings. You approve changes first."
    >
      <Conversation<EventMessage>
        api={`/s/${slug}/admin/assistant`}
        greeting="What would you like to plan or check?"
        suggestions={suggestions}
        failure="The assistant couldn’t answer. Check your events and hosts before you try again."
        unsure="The connection was lost, so check your events and hosts before trying again."
        revisable
        renderPart={(part) => <Part part={part} slug={slug} />}
      />
    </ChatPanel>
  );
}

function Part({
  part,
  slug,
}: {
  part: EventMessage["parts"][number];
  slug: string;
}) {
  const onNavigate = useChatLink();
  switch (part.type) {
    case "tool-reviewQueue":
      if (part.state !== "output-available")
        return <Progress part={part}>Checking requests…</Progress>;
      if ("error" in part.output) return null;
      return (
        <Link
          className={twMerge(
            panelStyles,
            "grid gap-2 px-3.5 py-2.5 hover:border-curtain",
          )}
          onClick={onNavigate}
          href={`/s/${slug}/admin/bookings?view=${part.output.view}&sort=created&direction=ascending&size=10&page=${part.output.page}`}
        >
          <span className="font-medium">
            {part.output.view === "review"
              ? "Pending bookings"
              : "Refund requests"}{" "}
            · {part.output.total ?? "Open queue"}
          </span>
          {part.output.entries.map((row) => (
            <span className="text-sm" key={row.position}>
              {row.position} · {row.event} · {row.startsAt.replace("T", " ")} ·{" "}
              {row.seats} {row.seats === 1 ? "seat" : "seats"} · {row.amount}
            </span>
          ))}
          <span className="text-sm underline">Review in Bookings</span>
        </Link>
      );
    case "tool-checkSchedule":
      return part.state === "output-available" ? null : (
        <Progress part={part}>Checking the host’s schedule…</Progress>
      );
    case "tool-lookUpStore":
      return part.state === "output-available" ? null : (
        <Progress part={part}>Looking at your store…</Progress>
      );

    case "tool-readReport":
      if (part.state !== "output-available") {
        return <Progress part={part}>Looking at your numbers…</Progress>;
      }
      if ("error" in part.output) return null;
      return (
        <ReportPanel
          report={part.output}
          bookings={`/s/${slug}/admin/bookings`}
        />
      );

    case "tool-manageStore":
    case "tool-createHost":
    case "tool-createEvent": {
      if (part.state === "approval-requested") {
        const { id, requestReason = "" } = part.approval;
        return (
          <ApprovalCard
            confirm={
              part.type === "tool-manageStore"
                ? (
                    {
                      editHost: "Save host",
                      editEvent: "Save event",
                      deleteEvent: "Permanently delete event",
                      duplicate: "Create draft",
                      addSession: "Add session",
                      reschedule: "Save session",
                      cancelSession: "Cancel session",
                    } as const
                  )[part.input.change.action]
                : part.type === "tool-createHost"
                  ? "Add host"
                  : "Create event"
            }
            dismiss="Not now"
            approvalId={id}
          >
            <Preview text={requestReason} />
          </ApprovalCard>
        );
      }
      if (part.state === "approval-responded" && part.approval.approved) {
        return <p className="text-soft">Saving…</p>;
      }
      if (
        part.state === "approval-responded" ||
        part.state === "output-denied"
      ) {
        // The server declines what the database would refuse. That's between
        // the server and the model, which tries again or explains it.
        if (part.approval.isAutomatic) return null;
        // What should change, if they typed that instead of pressing a button.
        return part.approval.reason ? (
          <Said>{changeIn(part.approval.reason)}</Said>
        ) : (
          <p className="text-soft">Nothing was changed.</p>
        );
      }
      if (part.state !== "output-available") {
        return <Progress part={part}>Writing it up…</Progress>;
      }
      if ("error" in part.output) return null;
      if (part.type === "tool-manageStore") {
        return (
          <Link
            href={`/s/${slug}/admin/${part.input.change.action === "deleteEvent" ? "events" : part.output.eventId ? `events/${part.output.eventId}` : "hosts"}`}
            onClick={onNavigate}
            className={twMerge(
              panelStyles,
              "block px-3.5 py-2.5 hover:border-curtain",
            )}
          >
            {part.output.label}
          </Link>
        );
      }
      if (part.type === "tool-createHost") {
        return (
          <Link
            href={`/s/${slug}/admin/hosts`}
            onClick={onNavigate}
            className={twMerge(
              panelStyles,
              "block px-3.5 py-2.5 hover:border-curtain",
            )}
          >
            Added {part.output.name} · View hosts
          </Link>
        );
      }
      const { event } = part.output;
      return (
        <Link
          href={`/s/${slug}/admin/events/${event.id}`}
          onClick={onNavigate}
          className={twMerge(
            panelStyles,
            "block px-3.5 py-2.5 hover:border-curtain",
          )}
        >
          <span className="font-medium">{event.title}</span>
          <span className="block text-sm text-soft">
            {event.first ?? "No dates yet"}
            {event.dates > 1 && ` and ${event.dates - 1} more`}
          </span>
          <span className="block text-sm">
            {event.status === "published"
              ? "Published. Open it to add images."
              : "Draft. Open it to add images, link a Shopify product if you sell it there, and publish it."}
          </span>
        </Link>
      );
    }

    default:
      return null;
  }
}

type Report = Exclude<
  Extract<
    EventMessage["parts"][number],
    { type: "tool-readReport"; state: "output-available" }
  >["output"],
  { error: string }
>;

/** The totals as the server counted them, whatever the model makes of them. */
function ReportPanel({
  report: { period, sessionsHeld, waitingNow },
  bookings,
}: {
  report: Report;
  bookings: string;
}) {
  const onNavigate = useChatLink();
  const { count, seatsBooked, seats, paid, stillToBePaid } = sessionsHeld;
  const waiting = [
    { view: "review", label: "To accept", count: waitingNow.bookingsToAccept },
    { view: "refunds", label: "Refunds", count: waitingNow.refundsToDecide },
    { view: "unpaid", label: "Unpaid", count: waitingNow.unpaidBookings },
  ].filter(({ count }) => count > 0);
  return (
    <div className={twMerge(panelStyles, "grid gap-3 px-3.5 py-3 text-sm")}>
      <p className="font-medium">{period}</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 tabular-nums [&_dt]:text-soft">
        <div>
          <dt>Sessions</dt>
          <dd>{count}</dd>
        </div>
        <div>
          <dt>Seats booked</dt>
          <dd>
            {seatsBooked} of {seats}
          </dd>
        </div>
        <div>
          <dt>Paid</dt>
          <dd>{paid}</dd>
        </div>
        <div>
          <dt>Still to be paid</dt>
          <dd>{stillToBePaid}</dd>
        </div>
      </dl>
      {waiting.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <p className="w-full text-soft">Waiting now</p>
          {waiting.map(({ view, label, count }) => (
            <Link
              key={view}
              href={`${bookings}?view=${view}`}
              onClick={onNavigate}
              className={buttonStyles({ small: true })}
            >
              {label}
              <span className="tabular-nums opacity-75">{count}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/** What will be saved, in the server's words. The first paragraph asks. */
function Preview({ text }: { text: string }) {
  const [question, ...details] = text.split("\n\n");
  return (
    <div className="grid gap-2.5">
      <p className="font-medium">{question}</p>
      <p className="whitespace-pre-line">{details.join("\n\n")}</p>
    </div>
  );
}
