"use client";

import { Show } from "@clerk/nextjs";
import Link from "next/link";
import { usePathname, useSelectedLayoutSegment } from "next/navigation";
import { Suspense } from "react";
import type { SupportMessage } from "@/agent/support-agent";
import {
  type Answer,
  ApprovalCard,
  ChatSheet,
  ChatTrigger,
  Conversation,
  Progress,
} from "./chat";

const suggestions = [
  "What’s coming up?",
  "Move my booking to another date",
  "Cancel a booking and get a refund",
];

export function SupportChat({
  slug,
  storeName,
}: {
  slug: string;
  storeName: string;
}) {
  return (
    <ChatSheet
      trigger={
        // On some pages the segment isn't known until they're requested. This
        // keeps the button in what's prerendered of them.
        <Suspense fallback={<ChatTrigger>Ask for help</ChatTrigger>}>
          <TriggerForCustomers />
        </Suspense>
      }
      title={`${storeName} assistant`}
      description="Finds events and manages your bookings. It asks before it changes anything. The store’s owner can read this chat."
    >
      {(close) => (
        <>
          <Show when="signed-in">
            <Conversation<SupportMessage>
              api={`/s/${slug}/support`}
              greeting="What can I help you with?"
              suggestions={suggestions}
              failure="The assistant couldn’t answer. Your bookings are unchanged."
              writes={[
                "tool-bookSeats",
                "tool-changeBooking",
                "tool-cancelBooking",
                "tool-requestRefund",
              ]}
              renderPart={(part, onAnswer) => (
                <Part {...{ part, slug, onAnswer }} onNavigate={close} />
              )}
            />
          </Show>
          <Show when="signed-out">
            <SignInFirst />
          </Show>
        </>
      )}
    </ChatSheet>
  );
}

/** The back office has an assistant of its own. See event-assistant.tsx. */
function TriggerForCustomers() {
  if (useSelectedLayoutSegment() === "admin") return null;
  return <ChatTrigger>Ask for help</ChatTrigger>;
}

function SignInFirst() {
  const pathname = usePathname();
  return (
    <div className="grid justify-items-start gap-4 p-5">
      <p>Sign in, so the assistant can find and manage your bookings.</p>
      <Link
        href={`/sign-in?redirect_url=${encodeURIComponent(pathname)}`}
        className="btn btn-primary"
      >
        Sign in
      </Link>
    </div>
  );
}

function Part({
  part,
  slug,
  onNavigate,
  onAnswer,
}: {
  part: SupportMessage["parts"][number];
  slug: string;
  onNavigate: () => void;
  onAnswer: Answer;
}) {
  switch (part.type) {
    case "tool-searchEvents":
      if (part.state !== "output-available") return <LookingUp part={part} />;
      if ("error" in part.output) return null;
      return (
        <ul className="grid gap-2">
          {part.output.events.slice(0, 5).map((event) => (
            <li key={event.slug}>
              <Link
                href={`/s/${slug}/events/${event.slug}`}
                onClick={onNavigate}
                className="panel block px-3.5 py-2.5 hover:border-curtain"
              >
                <span className="font-medium">{event.title}</span>
                <span className="block text-sm text-soft">
                  {event.price}
                  {event.sessions[0] &&
                    ` · ${event.sessions[0].when} · ${event.sessions[0].seatsLeft} left`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      );

    case "tool-listMyBookings":
      if (part.state !== "output-available") return <LookingUp part={part} />;
      if ("error" in part.output) return null;
      return (
        <ul className="grid gap-2">
          {part.output.bookings.slice(0, 5).map((booking) => (
            <li key={booking.id}>
              <BookingCard {...{ booking, slug, onNavigate }} />
            </li>
          ))}
        </ul>
      );

    case "tool-getEventDetails":
      return part.state === "output-available" ? null : (
        <LookingUp part={part} />
      );

    case "tool-bookSeats":
    case "tool-changeBooking":
    case "tool-cancelBooking":
    case "tool-requestRefund":
      if (part.state === "approval-requested") {
        const { id, requestReason } = part.approval;
        return (
          <ApprovalCard
            confirm="Confirm"
            dismiss="Don’t do it"
            onAnswer={(approved) => onAnswer(id, approved)}
          >
            <p className="font-medium">{requestReason}</p>
          </ApprovalCard>
        );
      }
      if (part.state === "approval-responded") {
        return (
          <p className="text-soft">
            {part.approval.approved ? "Confirmed. Working on it…" : "Stopped."}
          </p>
        );
      }
      if (part.state === "output-denied") {
        return <p className="text-soft">Nothing was changed.</p>;
      }
      if (part.state !== "output-available") return <LookingUp part={part} />;
      if ("error" in part.output) return null;
      return (
        <ul className="grid gap-2">
          {("bookings" in part.output
            ? part.output.bookings
            : [part.output.booking]
          ).map((booking) => (
            <li key={booking.id}>
              <BookingCard {...{ booking, slug, onNavigate }} />
            </li>
          ))}
        </ul>
      );

    default:
      return null;
  }
}

function LookingUp({ part }: { part: { state: string } }) {
  return <Progress part={part}>Looking that up…</Progress>;
}

const statusLabel = {
  pending: "Awaiting confirmation",
  confirmed: "Confirmed",
  rejected: "Declined",
  cancelled: "Cancelled",
};
const paymentLabel = {
  not_required: "",
  unpaid: "",
  paid: ", paid",
  refund_requested: ", refund requested",
  refunded: ", refunded",
  not_fully_refunded: ", not fully refunded",
  refund_declined: ", refund declined",
};

function BookingCard({
  booking,
  slug,
  onNavigate,
}: {
  booking: {
    checkout?: { payBy?: string; payLink?: string };
    id: string;
    reference: string;
    event: string;
    when: string;
    seats: number;
    status: keyof typeof statusLabel;
    payment: keyof typeof paymentLabel;
  };
  slug: string;
  onNavigate: () => void;
}) {
  const { payLink, payBy } = booking.checkout ?? {};
  return (
    <>
      <Link
        href={`/s/${slug}/bookings/${booking.id}`}
        onClick={onNavigate}
        className="panel block px-3.5 py-2.5 hover:border-curtain"
      >
        <span className="font-medium">{booking.event}</span>
        <span className="block text-sm text-soft">
          {booking.when} · {booking.seats}{" "}
          {booking.seats === 1 ? "seat" : "seats"}
        </span>
        <span className="block text-sm">
          {statusLabel[booking.status]}
          {paymentLabel[booking.payment]} ·{" "}
          <span className="font-mono">{booking.reference}</span>
        </span>
      </Link>
      {payLink && (
        // In a new tab, because leaving this one ends the conversation.
        <a
          href={payLink}
          target="_blank"
          rel="noreferrer"
          className="btn btn-primary btn-small mt-2"
        >
          Pay by {payBy}
        </a>
      )}
    </>
  );
}
