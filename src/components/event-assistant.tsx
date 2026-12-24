"use client";

import Link from "next/link";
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
  "A two-hour class next Saturday at 2 pm",
  "The same evening every Thursday for a month",
  "Something like our last event",
];

/** Turns a description into a new event, and deletes drafts. For staff. */
export function EventAssistant({ slug }: { slug: string }) {
  return (
    <ChatSheet
      trigger={<ChatTrigger>Plan an event</ChatTrigger>}
      title="Event assistant"
      description="Writes a new event from what you tell it. It can delete drafts too. Nothing happens before you confirm it."
    >
      {(close) => (
        <Conversation<EventMessage>
          api={`/s/${slug}/admin/assistant`}
          greeting="What are you planning? Say what it is, when, for how many people and what a seat costs."
          suggestions={suggestions}
          failure="The assistant couldn’t answer. Check your events before you try again."
          writes={["tool-createEvent", "tool-deleteEvent"]}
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

    case "tool-createEvent": {
      if (part.state !== "output-available") {
        return (
          <Unfinished
            part={part}
            onAnswer={onAnswer}
            words={{
              preparing: "Writing it up…",
              confirm: "Create event",
              dismiss: "Not now",
              confirmed: "Creating it…",
              dismissed: "Nothing was created.",
            }}
          />
        );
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
            {event.sessions[0] ?? "No dates yet"}
            {event.sessions.length > 1 &&
              ` and ${event.sessions.length - 1} more`}
          </span>
          <span className="block text-sm">
            {event.status === "published"
              ? "Published. Open it to add images."
              : "Draft. Open it to add images and publish it."}
          </span>
        </Link>
      );
    }

    case "tool-deleteEvent":
      if (part.state !== "output-available") {
        return (
          <Unfinished
            part={part}
            onAnswer={onAnswer}
            words={{
              preparing: "Finding the draft…",
              confirm: "Delete draft",
              dismiss: "Keep it",
              confirmed: "Deleting it…",
              dismissed: "Nothing was deleted.",
            }}
          />
        );
      }
      if ("error" in part.output) return null;
      return <p className="text-soft">Deleted “{part.output.title}”.</p>;

    default:
      return null;
  }
}

/** Something that has to be confirmed, up to when it's done. */
function Unfinished({
  part,
  words,
  onAnswer,
}: {
  part: Extract<
    EventMessage["parts"][number],
    { type: "tool-createEvent" | "tool-deleteEvent" }
  >;
  words: {
    preparing: string;
    confirm: string;
    dismiss: string;
    confirmed: string;
    dismissed: string;
  };
  onAnswer: Answer;
}) {
  if (part.state === "approval-requested") {
    const { id, requestReason = "" } = part.approval;
    return (
      <ApprovalCard
        confirm={words.confirm}
        dismiss={words.dismiss}
        onAnswer={(approved) => onAnswer(id, approved)}
      >
        <Preview text={requestReason} />
      </ApprovalCard>
    );
  }
  if (part.state === "approval-responded" && part.approval.approved) {
    return <p className="text-soft">{words.confirmed}</p>;
  }
  if (part.state === "approval-responded" || part.state === "output-denied") {
    // The server declines what the database would refuse. That's between the
    // server and the model, which tries again or explains it.
    if (part.approval.isAutomatic) return null;
    // What should change, if they typed that instead of pressing a button.
    return part.approval.reason ? (
      <Said>{part.approval.reason}</Said>
    ) : (
      <p className="text-soft">{words.dismissed}</p>
    );
  }
  return <Progress part={part}>{words.preparing}</Progress>;
}

/** What will happen, in the server's words. The first paragraph asks. */
function Preview({ text }: { text: string }) {
  const [question, ...details] = text.split("\n\n");
  return (
    <div className="grid gap-2.5">
      <p className="font-medium">{question}</p>
      <p className="whitespace-pre-line">{details.join("\n\n")}</p>
    </div>
  );
}
