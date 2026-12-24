"use client";

import { useChat } from "@ai-sdk/react";
import { Show } from "@clerk/nextjs";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
} from "ai";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { SupportMessage } from "@/agent/support-agent";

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
  const [open, setOpen] = useState(false);
  return (
    <Drawer side="end" open={open} onOpenChange={setOpen}>
      <DrawerTrigger className="btn btn-primary fixed right-4 bottom-4 z-10 shadow-lg sm:right-6 sm:bottom-6">
        Ask for help
      </DrawerTrigger>
      <DrawerBackdrop className="bg-ink/40" />
      {/* Stays mounted, so closing the sheet doesn't lose the conversation. */}
      <DrawerContent keepMounted className="chat-sheet">
        <div className="flex items-start gap-4 border-b border-line px-5 py-4">
          <div className="mr-auto">
            <DrawerTitle className="font-display text-lg leading-tight font-semibold">
              {storeName} assistant
            </DrawerTitle>
            <DrawerDescription className="mt-1.5 text-sm leading-snug text-soft">
              Finds events and manages your bookings. It asks before it changes
              anything.
            </DrawerDescription>
          </div>
          <DrawerClose className="btn btn-small">Close</DrawerClose>
        </div>
        <Show when="signed-in">
          <Conversation slug={slug} onNavigate={() => setOpen(false)} />
        </Show>
        <Show when="signed-out">
          <SignInFirst />
        </Show>
      </DrawerContent>
    </Drawer>
  );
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

const writes = new Set([
  "tool-bookSeats",
  "tool-changeBooking",
  "tool-cancelBooking",
  "tool-requestRefund",
]);

function Conversation({
  slug,
  onNavigate,
}: {
  slug: string;
  onNavigate: () => void;
}) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const [transport] = useState(
    () =>
      new DefaultChatTransport<SupportMessage>({ api: `/s/${slug}/support` }),
  );
  const {
    messages,
    sendMessage,
    addToolApprovalResponse,
    status,
    error,
    regenerate,
  } = useChat<SupportMessage>({
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: ({ message }) => {
      const changed = message.parts.some(
        (part) => writes.has(part.type) && "output" in part && part.output,
      );
      // The page behind the chat may be showing the booking that just changed.
      if (changed) router.refresh();
    },
  });

  const busy = status === "submitted" || status === "streaming";
  const waiting = messages
    .at(-1)
    ?.parts.some((p) => "state" in p && p.state === "approval-requested");

  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls when they change
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  function send(text: string) {
    if (!text.trim() || busy || waiting) return;
    sendMessage({ text });
    setInput("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    send(input);
  }

  return (
    <>
      <div
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5 [&_p]:text-[0.9375rem] [&_p]:leading-normal"
        aria-live="polite"
        aria-busy={busy}
      >
        {messages.length === 0 && (
          <div className="grid justify-items-start gap-2">
            <p className="mb-1">What can I help you with?</p>
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className="btn btn-small"
                onClick={() => send(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
        )}
        {messages.map((message) => (
          <div
            key={message.id}
            className={
              message.role === "user"
                ? "ml-10 self-end rounded-xl bg-ink px-3.5 py-2 text-white"
                : "grid gap-3"
            }
          >
            {message.parts.map((part, index) => (
              <Part
                // Parts have no id, and are only ever appended.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                key={index}
                part={part}
                slug={slug}
                onNavigate={onNavigate}
                onAnswer={(id, approved) =>
                  addToolApprovalResponse({ id, approved })
                }
              />
            ))}
          </div>
        ))}
        {status === "submitted" && <p className="text-soft">Thinking…</p>}
        {error && (
          <div role="alert" className="grid justify-items-start gap-2">
            <p>The assistant couldn’t answer. Your bookings are unchanged.</p>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => regenerate()}
            >
              Try again
            </button>
          </div>
        )}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="flex gap-2 border-t border-line p-4">
        <input
          className="field"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          aria-label="Message"
          placeholder={waiting ? "Answer the question above first" : "Message"}
          maxLength={2000}
          autoComplete="off"
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={busy || waiting || !input.trim()}
        >
          Send
        </button>
      </form>
    </>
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
  onAnswer: (approvalId: string, approved: boolean) => void;
}) {
  switch (part.type) {
    case "text":
      return <p className="whitespace-pre-wrap">{part.text}</p>;

    case "tool-searchEvents":
      if (part.state !== "output-available") return <Progress part={part} />;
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
      if (part.state !== "output-available") return <Progress part={part} />;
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
        <Progress part={part} />
      );

    case "tool-bookSeats":
    case "tool-changeBooking":
    case "tool-cancelBooking":
    case "tool-requestRefund":
      if (part.state === "approval-requested") {
        const { id, requestReason } = part.approval;
        return (
          <div className="rounded-xl border-2 border-curtain p-4">
            <p className="font-medium">{requestReason}</p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={() => onAnswer(id, true)}
              >
                Confirm
              </button>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => onAnswer(id, false)}
              >
                Don’t do it
              </button>
            </div>
          </div>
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
      if (part.state !== "output-available") return <Progress part={part} />;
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

function Progress({ part }: { part: { state: string } }) {
  if (part.state === "output-error") return null;
  return <p className="text-soft">Looking that up…</p>;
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
  refund_declined: ", refund declined",
};

function BookingCard({
  booking,
  slug,
  onNavigate,
}: {
  booking: {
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
  return (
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
  );
}
