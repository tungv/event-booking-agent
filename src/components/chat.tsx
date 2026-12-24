"use client";

import { useChat } from "@ai-sdk/react";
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
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type UIMessage,
} from "ai";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  Fragment,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { tooBusy } from "@/agent/busy";
import { asChange } from "@/agent/change";

/** The button in the corner of the page that opens a chat. */
export function ChatTrigger({ children }: { children: ReactNode }) {
  return (
    <DrawerTrigger className="btn btn-primary fixed right-4 bottom-4 z-10 shadow-lg sm:right-6 sm:bottom-6">
      {children}
    </DrawerTrigger>
  );
}

/** The sheet that a chat is in. */
export function ChatSheet({
  trigger,
  title,
  description,
  children,
}: {
  /** A ChatTrigger. The conversation stays when it's not there. */
  trigger: ReactNode;
  title: string;
  description: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Drawer side="end" open={open} onOpenChange={setOpen}>
      {trigger}
      <DrawerBackdrop className="bg-ink/40" />
      {/* Stays mounted, so closing the sheet doesn't lose the conversation. */}
      <DrawerContent keepMounted className="chat-sheet">
        <div className="flex items-start gap-4 border-b border-line px-5 py-4">
          <div className="mr-auto">
            <DrawerTitle className="font-display text-lg leading-tight font-semibold">
              {title}
            </DrawerTitle>
            <DrawerDescription className="mt-1.5 text-sm leading-snug text-soft">
              {description}
            </DrawerDescription>
          </div>
          <DrawerClose className="btn btn-small">Close</DrawerClose>
        </div>
        {children(() => setOpen(false))}
      </DrawerContent>
    </Drawer>
  );
}

/** Answers a confirmation card. Declining can say what should be different. */
export type Answer = (
  approvalId: string,
  approved: boolean,
  reason?: string,
) => void;

export function Conversation<Message extends UIMessage>({
  api,
  greeting,
  suggestions,
  failure,
  writes,
  revisable = false,
  renderPart,
}: {
  api: string;
  greeting: string;
  suggestions: string[];
  failure: string;
  /** Tools that change what the page behind the chat may be showing. */
  writes: Message["parts"][number]["type"][];
  /** Lets people answer a card with a message, to have something changed. */
  revisable?: boolean;
  /** Everything but text. */
  renderPart: (part: Message["parts"][number], answer: Answer) => ReactNode;
}) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const [transport] = useState(
    () => new DefaultChatTransport<Message>({ api }),
  );
  const {
    messages,
    sendMessage,
    addToolApprovalResponse,
    status,
    error,
    regenerate,
  } = useChat<Message>({
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: ({ message }) => {
      if (hasChanged(message)) router.refresh();
    },
  });

  /** Whether something was saved, which the page behind may be showing. */
  function hasChanged(message?: Message) {
    return message?.parts.some(
      (part) =>
        writes.includes(part.type) &&
        isToolUIPart(part) &&
        part.state === "output-available" &&
        !(part.output as { error?: string }).error,
    );
  }

  const busy = status === "submitted" || status === "streaming";
  const cards = (messages.at(-1)?.parts ?? [])
    .filter(isToolUIPart)
    .filter((part) => part.state === "approval-requested");
  const blocked = busy || (cards.length > 0 && !revisable);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls when they change
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  const answer: Answer = (id, approved, reason) => {
    addToolApprovalResponse({ id, approved, reason });
  };

  function send(text: string) {
    if (!text.trim() || blocked) return;
    if (cards.length > 0) {
      const reason = asChange(text.trim());
      for (const { approval } of cards) answer(approval.id, false, reason);
    } else {
      sendMessage({ text });
    }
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
            <p className="mb-1">{greeting}</p>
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
        {messages.map((message) =>
          message.role === "user" ? (
            <Said key={message.id}>
              {message.parts.map((part) =>
                part.type === "text" ? part.text : null,
              )}
            </Said>
          ) : (
            <div key={message.id} className="grid gap-3">
              {message.parts.map((part, index) => (
                // Parts have no id, and are only ever appended.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                <Fragment key={index}>
                  {part.type === "text" ? (
                    <p className="whitespace-pre-wrap">{part.text}</p>
                  ) : (
                    renderPart(part, answer)
                  )}
                </Fragment>
              ))}
            </div>
          ),
        )}
        {status === "submitted" && <p className="text-soft">Thinking…</p>}
        {error &&
          // Trying again starts the answer over, and would do it twice.
          (hasChanged(messages.at(-1)) ? (
            <p role="alert">
              That’s saved. The assistant couldn’t say anything about it.
            </p>
          ) : (
            <div role="alert" className="grid justify-items-start gap-2">
              <p>{error.message === tooBusy ? tooBusy : failure}</p>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => regenerate()}
              >
                Try again
              </button>
            </div>
          ))}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="flex gap-2 border-t border-line p-4">
        <input
          className="field"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          aria-label="Message"
          placeholder={
            cards.length === 0
              ? "Message"
              : revisable
                ? "Or say what to change"
                : "Answer the question above first"
          }
          maxLength={2000}
          autoComplete="off"
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={blocked || !input.trim()}
        >
          Send
        </button>
      </form>
    </>
  );
}

/** Something the person wrote. */
export function Said({ children }: { children: ReactNode }) {
  return (
    <div className="ml-10 justify-self-end self-end rounded-xl bg-ink px-3.5 py-2 text-white">
      <p className="whitespace-pre-wrap">{children}</p>
    </div>
  );
}

/** Asks before the assistant does something. The server wrote the question. */
export function ApprovalCard({
  children,
  confirm,
  dismiss,
  onAnswer,
}: {
  children: ReactNode;
  confirm: string;
  dismiss: string;
  onAnswer: (approved: boolean) => void;
}) {
  return (
    <div className="rounded-xl border-2 border-curtain p-4">
      {children}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className="btn btn-primary btn-small"
          onClick={() => onAnswer(true)}
        >
          {confirm}
        </button>
        <button
          type="button"
          className="btn btn-small"
          onClick={() => onAnswer(false)}
        >
          {dismiss}
        </button>
      </div>
    </div>
  );
}

/** Shown until a tool has its result. */
export function Progress({
  part,
  children,
}: {
  part: { state: string };
  children: ReactNode;
}) {
  if (part.state === "output-error") return null;
  return <p className="text-soft">{children}</p>;
}
