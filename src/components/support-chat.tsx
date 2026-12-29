"use client";

import { Show } from "@clerk/nextjs";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { twMerge } from "tailwind-merge";
import type { SupportMessage } from "@/agent/support-agent";
import { BookingReference } from "@/components/booking-reference";
import { buttonStyles } from "@/components/button";
import { panelStyles } from "@/components/styles";
import {
  ApprovalCard,
  ChatPanel,
  ChatTrigger,
  Conversation,
  Progress,
  useChatLink,
} from "./chat";

const suggestions = [
  "What’s coming up?",
  "Move my booking to another date",
  "Cancel a booking and get a refund",
];

/** For customers. The back office has its own, in event-assistant.tsx. */
export function SupportChat({
  slug,
  storeName,
}: {
  slug: string;
  storeName: string;
}) {
  return (
    <ChatPanel
      trigger={<ChatTrigger>Ask for help</ChatTrigger>}
      title={`${storeName} assistant`}
      description="Finds events and manages your bookings. It asks before it changes anything."
    >
      <Show when="signed-in">
        <Conversation<SupportMessage>
          api={`/s/${slug}/support`}
          greeting="What can I help you with?"
          suggestions={suggestions}
          failure="The assistant couldn’t answer. Your bookings are unchanged."
          unsure="The connection was lost, so check My bookings to see whether that was done."
          renderPart={(part) => <Part part={part} slug={slug} />}
        />
      </Show>
      <Show when="signed-out">
        <SignInFirst />
      </Show>
    </ChatPanel>
  );
}

function SignInFirst() {
  const pathname = usePathname();
  return (
    <div className="grid justify-items-start gap-4 p-5">
      <p>Sign in, so the assistant can find and manage your bookings.</p>
      <Link
        href={`/sign-in?redirect_url=${encodeURIComponent(pathname)}`}
        className={buttonStyles({ variant: "primary" })}
      >
        Sign in
      </Link>
    </div>
  );
}

function Part({
  part,
  slug,
}: {
  part: SupportMessage["parts"][number];
  slug: string;
}) {
  const onNavigate = useChatLink();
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
                className={twMerge(
                  panelStyles,
                  "block px-3.5 py-2.5 hover:border-curtain",
                )}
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
              <BookingCard {...{ booking, slug }} />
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
          <ApprovalCard confirm="Confirm" dismiss="Don’t do it" approvalId={id}>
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
              <BookingCard {...{ booking, slug }} />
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
}) {
  const onNavigate = useChatLink();
  const { payLink, payBy } = booking.checkout ?? {};
  return (
    <>
      <Link
        href={`/s/${slug}/bookings/${booking.id}`}
        onClick={onNavigate}
        className={twMerge(
          panelStyles,
          "block px-3.5 py-2.5 hover:border-curtain",
        )}
      >
        <span className="font-medium">{booking.event}</span>
        <span className="block text-sm text-soft">
          {booking.when} · {booking.seats}{" "}
          {booking.seats === 1 ? "seat" : "seats"}
        </span>
        <span className="block text-sm">
          {statusLabel[booking.status]}
          {paymentLabel[booking.payment]} ·{" "}
          <BookingReference reference={booking.reference} />
        </span>
      </Link>
      {payLink && (
        // In a new tab, so that they can go on here once it's paid.
        <a
          href={payLink}
          target="_blank"
          rel="noreferrer"
          className={buttonStyles({
            variant: "primary",
            small: true,
            className: "mt-2",
          })}
        >
          Pay by {payBy}
        </a>
      )}
    </>
  );
}
