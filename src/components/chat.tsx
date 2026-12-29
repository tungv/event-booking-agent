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
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import {
  createScrollAreaController,
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaScrollToEnd,
  ScrollAreaViewport,
} from "@ui-sdk/react/scroll-area";
import { Textarea } from "@ui-sdk/react/textarea";
import {
  DefaultChatTransport,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type UIMessage,
} from "ai";
import { useRouter } from "next/navigation";
import {
  Component,
  type FormEvent,
  Fragment,
  type ReactNode,
  Suspense,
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
import { Icon } from "./icon";

/** The button in the corner of the page that opens a chat. */
export function ChatTrigger({ children }: { children: ReactNode }) {
  return (
    <DialogTrigger className="btn btn-primary data-open:invisible fixed right-4 bottom-4 z-10 shadow-lg sm:right-6 sm:bottom-6">
      <Icon name="agent" />
      {children}
    </DialogTrigger>
  );
}

/** Share the page on desktop and take the full screen on small devices. */
export function ChatPanel({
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
  const [compact, setCompact] = useState(true);
  useEffect(() => {
    const screen = window.matchMedia("(width < 64rem)");
    const sync = () => setCompact(screen.matches);
    sync();
    screen.addEventListener("change", sync);
    return () => screen.removeEventListener("change", sync);
  }, []);
  // Most people never open it, so it isn't loaded with every page.
  const [wasOpened, setWasOpened] = useState(false);
  function change(next: boolean) {
    setOpen(next);
    if (next) setWasOpened(true);
  }
  return (
    <Dialog
      modal={compact}
      closeOnOutsidePress={false}
      open={open}
      onOpenChange={change}
    >
      {trigger}

      {/* Stays mounted, so closing the panel doesn't interrupt an answer. */}
      <DialogContent keepMounted className="chat-panel">
        <div className="flex items-start gap-3 px-5 pt-5 pb-2">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-curtain text-white">
            <Icon name="agent" />
          </span>
          <div className="mr-auto min-w-0 wrap-anywhere">
            <DialogTitle className="font-display text-lg leading-tight font-semibold">
              {title}
            </DialogTitle>
            <DialogDescription className="mt-1 text-[13px] leading-snug text-soft">
              {description}
            </DialogDescription>
          </div>
          <DialogClose
            aria-label="Close"
            className="chat-action size-9 shrink-0 justify-center"
          >
            <Icon name="close" />
          </DialogClose>
        </div>
        {wasOpened && (
          <ChatBoundary>
            <Suspense fallback={<ChatLoading />}>
              {children(() => {
                if (compact) setOpen(false);
              })}
            </Suspense>
          </ChatBoundary>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Keep the page and the panel's close control available if a card fails. */
class ChatBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="grid justify-items-start gap-3 p-5">
        <p>The assistant couldn’t display this chat.</p>
        <button
          type="button"
          className="btn btn-small"
          onClick={() => this.setState({ failed: false })}
        >
          Open latest chat
        </button>
      </div>
    );
  }
}

function ChatLoading() {
  return (
    <div className="grid gap-3 p-5">
      <output className="text-sm text-soft">Opening your chat…</output>
      <div className="skeleton h-10 w-2/3 justify-self-end rounded-2xl" />
      <div className="skeleton h-4 w-5/6" />
      <div className="skeleton h-4 w-1/2" />
    </div>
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
    return <ChatLoading />;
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
  const [historyOpen, setHistoryOpen] = useState(false);
  const [input, setInput] = useState("");
  const [scroll] = useState(createScrollAreaController);
  const composer = useRef<HTMLTextAreaElement>(null);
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

  const hasMessages = messages.length > 0;
  const showNewChat = historyOpen || hasMessages;
  const onReload = () => onOpen(id);
  const busy = status === "submitted" || status === "streaming";
  const cards = (messages.at(-1)?.parts ?? [])
    .filter(isToolUIPart)
    .filter((part) => part.state === "approval-requested");
  const problem = error && problemIn(error);
  const blocked =
    busy || problem !== undefined || (cards.length > 0 && !revisable);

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
    scroll.scrollToEnd({ behavior: "smooth" });
    setInput("");
    composer.current?.focus({ preventScroll: true });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    send(input);
  }

  return (
    <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)]">
      <History
        visible={historyOpen}
        showNewChat={showNewChat}
        onVisible={setHistoryOpen}
        api={api}
        disabled={busy}
        current={id}
        onOpen={onOpen}
        onClear={() => onOpen()}
      />
      <div
        inert={historyOpen}
        className="col-start-1 row-start-2 flex min-h-0 flex-col"
      >
        <ScrollArea
          controller={scroll}
          stickToEnd={hasMessages}
          className="relative min-h-0 flex-1 rounded-none border-0"
        >
          <ScrollAreaViewport
            role="log"
            aria-label="Conversation"
            aria-busy={busy}
            className="size-full overscroll-contain"
          >
            <ScrollAreaContent className="flex min-h-full flex-col gap-5 p-5 wrap-anywhere text-[0.9375rem] leading-relaxed">
              {!hasMessages && (
                <div className="my-auto grid gap-2 py-4">
                  <h2 className="mb-3 font-display text-2xl leading-tight font-semibold">
                    {greeting}
                  </h2>
                  {suggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      className="group flex items-center justify-between gap-3 rounded-2xl border border-line bg-card px-4 py-3 text-left text-sm shadow-xs transition-colors hover:border-curtain/40 hover:bg-curtain-wash/50"
                      onClick={() => send(suggestion)}
                    >
                      {suggestion}
                      <Icon
                        name="arrow"
                        className="size-4 rotate-45 text-soft group-hover:text-curtain"
                      />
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
                  <div key={message.id} className="grid grid-cols-1 gap-3">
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
              {status === "submitted" && (
                <p className="text-soft motion-safe:animate-pulse">Thinking…</p>
              )}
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
            </ScrollAreaContent>
          </ScrollAreaViewport>
          <ScrollAreaScrollToEnd
            aria-label="Jump to latest"
            className="absolute bottom-3 left-1/2 grid size-9 -translate-x-1/2 place-items-center rounded-full border border-line bg-card shadow-md transition-opacity not-data-visible:pointer-events-none not-data-visible:opacity-0"
          >
            <Icon name="arrow" className="size-4 rotate-180" />
          </ScrollAreaScrollToEnd>
        </ScrollArea>
        <div className="shrink-0 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <form
            onSubmit={submit}
            className="flex items-end gap-2 rounded-3xl border border-line bg-card p-2 pl-4 shadow-sm transition-shadow focus-within:border-curtain focus-within:ring-3 focus-within:ring-curtain/10"
          >
            <Textarea
              ref={composer}
              autoResize
              rows={1}
              submitShortcut="enter"
              className="max-h-[min(10rem,25dvh)] min-h-10 min-w-0 flex-1 resize-none border-0 bg-transparent px-0 py-2 text-base leading-6 shadow-none outline-none focus-visible:ring-0"
              value={input}
              onValueChange={setInput}
              aria-label="Message"
              placeholder={
                cards.length === 0
                  ? "Write a message…"
                  : revisable
                    ? "Or say what to change"
                    : "Answer the question above first"
              }
              maxLength={longestMessage}
              autoComplete="off"
            />
            <button
              type="submit"
              aria-label="Send"
              className="grid size-10 shrink-0 place-items-center rounded-full bg-curtain text-white transition-colors hover:bg-curtain-deep disabled:bg-paper disabled:text-soft"
              disabled={blocked || !input.trim()}
            >
              <Icon name="arrow" />
            </button>
          </form>
          <p className="mt-2 text-center text-xs text-soft">
            Platform operators can review a masked copy of this chat.
          </p>
        </div>
      </div>
    </div>
  );
}

function History({
  visible,
  showNewChat,
  onVisible,
  api,
  disabled,
  current,
  onClear,
  onOpen,
}: {
  api: string;
  disabled: boolean;
  visible: boolean;
  showNewChat: boolean;
  onVisible: (open: boolean) => void;
  current: string;
  onClear: () => void;
  onOpen: (id: string) => void;
}) {
  const [items, setItems] = useState<ChatSummary[] | "loading" | "error">(
    "loading",
  );
  async function showHistory() {
    if (visible && items !== "error") return;
    onVisible(true);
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
    <>
      <nav
        aria-label="Assistant"
        className="flex items-center gap-1 border-b border-line px-2 py-2 sm:px-3"
      >
        <button
          type="button"
          className="chat-action"
          aria-current={!visible ? "page" : undefined}
          onClick={() => onVisible(false)}
        >
          <Icon name="agent" className="size-4" />
          Chat
        </button>
        <button
          type="button"
          className="chat-action"
          disabled={disabled || (visible && items === "loading")}
          aria-current={visible ? "page" : undefined}
          onClick={showHistory}
        >
          <Icon name="history" className="size-4" />
          History
        </button>
        {showNewChat && (
          <button
            type="button"
            className="chat-action ml-auto"
            disabled={disabled}
            onClick={() => onOpen("")}
          >
            <Icon name="plus" className="size-4" />
            New chat
          </button>
        )}
      </nav>
      {visible && (
        <div className="col-start-1 row-start-2 z-10 overflow-auto overscroll-contain bg-card p-3 text-sm">
          {items === "loading"
            ? "Loading chats…"
            : items === "error"
              ? "Couldn’t load chats. Select History to retry."
              : items.length === 0
                ? "No saved chats yet."
                : items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={disabled}
                      aria-current={current === item.id}
                      className="grid w-full grid-cols-1 gap-1 rounded-xl px-3 py-3 text-left hover:bg-paper aria-current:bg-curtain-wash aria-current:font-semibold"
                      onClick={() =>
                        current === item.id ? onVisible(false) : onOpen(item.id)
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
          {Array.isArray(items) && items.length > 0 && (
            <StartOver api={api} disabled={disabled} onDone={onClear} />
          )}
        </div>
      )}
    </>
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
        className="mt-3 h-auto self-start border-0 bg-transparent p-0 text-sm font-normal text-soft underline underline-offset-3 hover:text-ink disabled:opacity-55"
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
  // New chat remains available in the toolbar.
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
    <div className="ml-10 justify-self-end self-end rounded-3xl rounded-br-md bg-paper px-4 py-2.5 text-ink">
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
    <div className="rounded-2xl border border-curtain/30 bg-curtain-wash/50 p-4">
      {children}
      <div className="mt-3 flex flex-wrap gap-2">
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
