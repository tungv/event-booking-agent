"use client";

import { useChat } from "@ai-sdk/react";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";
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
import type { RestoredChat } from "@/agent/chat";
import {
  type ChatSummary,
  chatHistorySchema,
  isCutOff,
  longestMessage,
  outcomeOf,
  type Problem,
  toRequest,
} from "@/lib/chat";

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
  /** A ChatTrigger. */
  trigger: ReactNode;
  title: string;
  description: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Most people never open it, so it isn't loaded with every page.
  const [wasOpened, setWasOpened] = useState(false);
  function change(next: boolean) {
    setOpen(next);
    if (next) setWasOpened(true);
  }
  return (
    <Drawer side="end" open={open} onOpenChange={change}>
      {trigger}
      <DrawerBackdrop className="bg-ink/40" />
      {/* Stays mounted, so closing the sheet doesn't interrupt an answer. */}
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
        {wasOpened && children(() => setOpen(false))}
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

type ConversationProps<Message extends UIMessage> = {
  api: string;
  greeting: string;
  suggestions: string[];
  failure: string;
  /** Said when nobody knows whether what they confirmed was done. */
  unsure: string;
  /** Lets people answer a card with a message, to have something changed. */
  revisable?: boolean;
  /** Everything but text. */
  renderPart: (part: Message["parts"][number], answer: Answer) => ReactNode;
};

/** The chat with an assistant, from where they left it. */
export function Conversation<Message extends UIMessage>(
  props: ConversationProps<Message>,
) {
  const { api } = props;
  const [chat, setChat] = useState<RestoredChat | "loading" | "failed">(
    "loading",
  );
  const [attempt, setAttempt] = useState(0);

  const [selected, select] = useState<string>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads it once more for each attempt
  useEffect(() => {
    const left = new AbortController();
    if (selected === "") {
      setChat({ messages: [] });
      return;
    }
    fetch(selected ? `${api}?chat=${encodeURIComponent(selected)}` : api, {
      signal: left.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`It answered ${response.status}.`);
        setChat(await response.json());
      })
      .catch(() => {
        if (!left.signal.aborted) setChat("failed");
      });
    return () => left.abort();
  }, [api, attempt, selected]);

  function load(id?: string) {
    select(id);
    setChat("loading");
    setAttempt((count) => count + 1);
  }

  if (chat === "loading") {
    return <p className="p-5 text-soft">Opening your chat…</p>;
  }
  if (chat === "failed") {
    return (
      <div role="alert" className="grid justify-items-start gap-2 p-5">
        <p>Your chat couldn’t be opened.</p>
        <button
          type="button"
          className="btn btn-small"
          onClick={() => load(selected)}
        >
          Try again
        </button>
        {selected && (
          <button
            type="button"
            className="btn btn-small"
            onClick={() => load()}
          >
            Open latest chat
          </button>
        )}
      </div>
    );
  }
  return (
    <OpenConversation<Message>
      // Another chat, or a newer state of the same one.
      key={`${api} ${attempt}`}
      {...props}
      restored={chat}
      onOpen={load}
    />
  );
}

function OpenConversation<Message extends UIMessage>({
  api,
  greeting,
  suggestions,
  failure,
  unsure,
  revisable = false,
  renderPart,
  restored,
  onOpen,
}: ConversationProps<Message> & {
  restored: RestoredChat;
  onOpen: (id?: string) => void;
}) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const [transport] = useState(
    () =>
      new DefaultChatTransport<Message>({
        api,
        prepareSendMessagesRequest: toRequest,
      }),
  );
  const {
    id,
    messages,
    sendMessage,
    addToolApprovalResponse,
    status,
    error,
    regenerate,
  } = useChat<Message>({
    id: restored.id,
    messages: restored.messages as Message[],
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: ({ message }) => {
      // The page behind may be showing what was changed.
      if (outcomeOf(message) !== "nothing") router.refresh();
    },
  });

  const onReload = () => onOpen(id);
  const busy = status === "submitted" || status === "streaming";
  const cards = (messages.at(-1)?.parts ?? [])
    .filter(isToolUIPart)
    .filter((part) => part.state === "approval-requested");
  const problem = error && problemIn(error);
  const blocked =
    busy || problem !== undefined || (cards.length > 0 && !revisable);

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
      <History api={api} disabled={busy} current={id} onOpen={onOpen} />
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
            <Fragment key={message.id}>
              <When metadata={message.metadata} />
              <Said>
                {message.parts.map((part) =>
                  part.type === "text" ? part.text : null,
                )}
              </Said>
            </Fragment>
          ) : (
            <div key={message.id} className="grid gap-3">
              {message.parts.map((part, index) => (
                // Parts have no id, and are only ever appended.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                <Fragment key={index}>
                  {part.type === "text" ? (
                    <p className="whitespace-pre-wrap">{part.text}</p>
                  ) : isUnsure(part) ? (
                    <p>{unsure}</p>
                  ) : (
                    renderPart(part, answer)
                  )}
                </Fragment>
              ))}
            </div>
          ),
        )}
        {status === "submitted" && <p className="text-soft">Thinking…</p>}
        {error && (
          <div role="alert" className="grid justify-items-start gap-2">
            <Trouble
              {...{ error, problem, failure, unsure, onReload }}
              outcome={outcomeOf(messages.at(-1))}
              onRetry={() => regenerate()}
            />
          </div>
        )}
        {status === "ready" && isCutOff(messages) && (
          <div className="grid justify-items-start gap-2">
            <p className="text-soft">The answer to this was cut off.</p>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => regenerate()}
            >
              Ask again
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
          placeholder={
            cards.length === 0
              ? "Message"
              : revisable
                ? "Or say what to change"
                : "Answer the question above first"
          }
          maxLength={longestMessage}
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
      {messages.length > 0 && (
        <StartOver api={api} disabled={busy} onDone={() => onOpen()} />
      )}
    </>
  );
}

function History({
  api,
  disabled,
  current,
  onOpen,
}: {
  api: string;
  disabled: boolean;
  current: string;
  onOpen: (id: string) => void;
}) {
  const [items, setItems] = useState<
    ChatSummary[] | "loading" | "error" | null
  >(null);
  async function toggle() {
    if (items) {
      setItems(null);
      return;
    }
    setItems("loading");
    try {
      const response = await fetch(`${api}?history=1`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      setItems(chatHistorySchema.parse(await response.json()));
    } catch {
      setItems("error");
    }
  }
  return (
    <div className="shrink-0 border-b border-line">
      <div className="flex justify-between px-5 py-2">
        <button
          type="button"
          className="btn btn-small"
          disabled={disabled || items === "loading"}
          aria-expanded={items !== null}
          onClick={toggle}
        >
          {items ? "Hide history" : "History"}
        </button>
        <button
          type="button"
          className="btn btn-small"
          disabled={disabled}
          onClick={() => onOpen("")}
        >
          New chat
        </button>
      </div>
      {items && (
        <div className="max-h-[30dvh] overflow-auto px-5 pb-3 text-sm">
          {items === "loading"
            ? "Loading chats…"
            : items === "error"
              ? "Couldn’t load chats. Close history and try again."
              : items.length === 0
                ? "No saved chats yet."
                : items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={disabled}
                      aria-current={current === item.id}
                      className="grid w-full border-t border-line py-2 text-left hover:underline aria-current:font-semibold"
                      onClick={() =>
                        current === item.id ? setItems(null) : onOpen(item.id)
                      }
                    >
                      <span className="truncate">
                        {item.title || "Untitled chat"}
                      </span>
                      <span className="text-xs text-soft">
                        {new Date(item.updated).toLocaleString()}
                        {current === item.id && " · Current"}
                      </span>
                    </button>
                  ))}
        </div>
      )}
    </div>
  );
}

/** Clears the chat, after asking. */
function StartOver({
  api,
  disabled,
  onDone,
}: {
  api: string;
  disabled: boolean;
  onDone: () => void;
}) {
  async function clear() {
    const response = await fetch(api, { method: "DELETE" });
    if (!response.ok) throw new Error("The chat couldn’t be cleared.");
    onDone();
  }
  return (
    <AlertDialog pendingAnnouncement="Clearing the chat">
      <AlertDialogTrigger
        disabled={disabled}
        className="mx-4 -mt-1 mb-3 h-auto self-start border-0 bg-transparent p-0 text-sm font-normal text-soft underline underline-offset-3 hover:text-ink disabled:opacity-55"
      >
        Clear all chats
      </AlertDialogTrigger>
      <AlertDialogBackdrop />
      <AlertDialogContent className="w-[min(28rem,calc(100vw-2rem))] p-6">
        <AlertDialogTitle className="font-display text-xl font-semibold">
          Clear all chats?
        </AlertDialogTitle>
        <AlertDialogDescription className="text-[0.9375rem] text-soft">
          This deletes every chat with this assistant in this store. Bookings,
          events and store records stay unchanged.
        </AlertDialogDescription>
        <AlertDialogClose
          action={clear}
          render={(props, state) => (
            <div className="grid gap-3">
              <p role="alert" className="text-sm text-curtain empty:hidden">
                {state.error instanceof Error && state.error.message}
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <AlertDialogClose className="btn">Cancel</AlertDialogClose>
                <button {...props} className="btn btn-primary">
                  {state.pending ? "Clearing…" : "Clear all chats"}
                </button>
              </div>
            </div>
          )}
        />
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** What the server said, if it's something they can do something about. */
function problemIn({ message }: Error) {
  try {
    const { code, error } = JSON.parse(message);
    const known: Problem[] = ["START_OVER", "MOVED_ON"];
    if (known.includes(code)) return { code: code as Problem, text: error };
  } catch {
    // Not from us.
  }
  return undefined;
}

/** What went wrong, and what they can do now. */
function Trouble({
  error,
  problem,
  outcome,
  failure,
  unsure,
  onRetry,
  onReload,
}: {
  error: Error;
  problem: ReturnType<typeof problemIn>;
  outcome: ReturnType<typeof outcomeOf>;
  failure: string;
  unsure: string;
  onRetry: () => void;
  onReload: () => void;
}) {
  // The button for this one is always there.
  if (problem?.code === "START_OVER") return <p>{problem.text}</p>;
  // Trying again starts the answer over, and would do it twice.
  if (!problem && outcome === "done") {
    return <p>That’s saved. The assistant couldn’t say anything about it.</p>;
  }
  const [text, label, act] = problem
    ? [problem.text, "Show the latest", onReload]
    : outcome === "unknown"
      ? [unsure, "Show the latest", onReload]
      : [error.message === tooBusy ? tooBusy : failure, "Try again", onRetry];
  return (
    <>
      <p>{text}</p>
      <button type="button" className="btn btn-small" onClick={act}>
        {label}
      </button>
    </>
  );
}

/** They said yes to it, and the connection was lost before it could say more. */
const isUnsure = (part: UIMessage["parts"][number]) =>
  isToolUIPart(part) &&
  part.state === "output-error" &&
  part.approval?.approved === true;

/** When they went on, after a while. Only messages from before have it. */
function When({ metadata }: { metadata: unknown }) {
  const { when } = (metadata ?? {}) as { when?: string };
  return when && <p className="self-center text-xs! text-soft">{when}</p>;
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
