"use client";

import Link from "next/link";
import { changeIn } from "@/agent/change";
import type { EventMessage } from "@/agent/event-agent";
import {
  type Answer,
  ApprovalCard,
  ChatSheet,
  ChatTrigger,
  Conversation,
  Progress,
  Said,
} from "./chat";

const suggestions = [
  "What needs my attention today?",
  "How full are the next two weeks?",
  "A two-hour class next Saturday at 2 pm",
  "The same evening every Thursday for a month",
];

/**
 * Turns a description into a new event, and answers questions about how things
 * are going. For staff, in the back office.
 */
export function EventAssistant({ slug }: { slug: string }) {
  return (
    <ChatSheet
      trigger={<ChatTrigger>Ask the assistant</ChatTrigger>}
      title="Event assistant"
      description="Writes a new event from what you tell it, and knows how your events are doing. You see an event before it’s created. Platform operators can review a masked copy of this chat."
    >
      {(close) => (
        <Conversation<EventMessage>
          api={`/s/${slug}/admin/assistant`}
          greeting="Ask about your sessions, seats and money. Or plan an event: say what it is, when, for how many people and, unless you sell it through Shopify, what a seat costs."
          suggestions={suggestions}
          failure="The assistant couldn’t answer. Check your events before you try again."
          unsure="The connection was lost, so check your events to see whether it was created."
          revisable
          renderPart={(part, onAnswer) => (
            <Part {...{ part, slug, onAnswer }} onNavigate={close} />
          )}
        />
      )}
    </ChatSheet>
  );
}

function Part({
  part,
  slug,
  onNavigate,
  onAnswer,
}: {
  part: EventMessage["parts"][number];
  slug: string;
  onNavigate: () => void;
  onAnswer: Answer;
}) {
  switch (part.type) {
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
          onNavigate={onNavigate}
        />
      );

    case "tool-createEvent": {
      if (part.state === "approval-requested") {
        const { id, requestReason = "" } = part.approval;
        return (
          <ApprovalCard
            confirm="Create event"
            dismiss="Not now"
            onAnswer={(approved) => onAnswer(id, approved)}
          >
            <Preview text={requestReason} />
          </ApprovalCard>
        );
      }
      if (part.state === "approval-responded" && part.approval.approved) {
        return <p className="text-soft">Creating it…</p>;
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
          <p className="text-soft">Nothing was created.</p>
        );
      }
      if (part.state !== "output-available") {
        return <Progress part={part}>Writing it up…</Progress>;
      }
      if ("error" in part.output) return null;
      const { event } = part.output;
      return (
        <Link
          href={`/s/${slug}/admin/events/${event.id}`}
          onClick={onNavigate}
          className="panel block px-3.5 py-2.5 hover:border-curtain"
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
  onNavigate,
}: {
  report: Report;
  bookings: string;
  onNavigate: () => void;
}) {
  const { count, seatsBooked, seats, paid, stillToBePaid } = sessionsHeld;
  const waiting = [
    { view: "review", label: "To accept", count: waitingNow.bookingsToAccept },
    { view: "refunds", label: "Refunds", count: waitingNow.refundsToDecide },
    { view: "unpaid", label: "Unpaid", count: waitingNow.unpaidBookings },
  ].filter(({ count }) => count > 0);
  return (
    <div className="panel grid gap-3 px-3.5 py-3 text-sm">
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
              className="btn btn-small"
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
