"use client";

import { useChat } from "@ai-sdk/react";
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
  createContext,
  type FormEvent,
  Fragment,
  type ReactNode,
  Suspense,
  use,
  useEffect,
  useRef,
  useState,
} from "react";
import { twMerge } from "tailwind-merge";
import { tooBusy } from "@/agent/busy";
import { asChange } from "@/agent/change";
import type { RestoredChat } from "@/agent/chat";
import { Button, buttonStyles, PrimaryButton } from "@/components/button";
import { skeletonStyles } from "@/components/styles";
import {
  isCutOff,
  longestMessage,
  outcomeOf,
  type Problem,
  toRequest,
} from "@/lib/chat";
import { chatActionStyles, History } from "./chat-history";
import { ChatNavigation, useNavigate, useNavigation } from "./chat-navigation";
import { Icon } from "./icon";

/** The button in the corner of the page that opens a chat. */
export function ChatTrigger({ children }: { children: ReactNode }) {
  return (
    <DialogTrigger
      className={buttonStyles({
        variant: "primary",
        className:
          "data-open:invisible fixed right-4 bottom-4 z-10 shadow-lg sm:right-6 sm:bottom-6",
      })}
    >
      <Icon name="agent" />
      {children}
    </DialogTrigger>
  );
}

const NavigateContext = createContext<(() => void) | null>(null);
export function useChatLink() {
  const onNavigate = use(NavigateContext);
  if (!onNavigate) throw new Error("Chat links require a ChatPanel");
  return onNavigate;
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
  children: ReactNode;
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
      <DialogContent
        keepMounted
        data-assistant=""
        className="fixed inset-y-0 right-0 left-auto m-0 flex h-dvh max-h-none w-screen max-w-none translate-none transform-none flex-col gap-0 overflow-hidden rounded-none border-0 border-l border-line bg-card p-0 shadow-none lg:w-(--assistant-width)"
      >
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
            className={twMerge(
              chatActionStyles,
              "size-9 shrink-0 justify-center",
            )}
          >
            <Icon name="close" />
          </DialogClose>
        </div>
        {wasOpened && (
          <ChatBoundary>
            <Suspense fallback={<ChatLoading />}>
              <NavigateContext
                value={() => {
                  if (compact) setOpen(false);
                }}
              >
                {children}
              </NavigateContext>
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
        <Button
          type="button"
          small
          onClick={() => this.setState({ failed: false })}
        >
          Open latest chat
        </Button>
      </div>
    );
  }
}

function ChatLoading() {
  return (
    <div className="grid gap-3 p-5">
      <output className="text-sm text-soft">Opening your chat…</output>
      <div
        className={twMerge(
          skeletonStyles,
          "h-10 w-2/3 justify-self-end rounded-2xl",
        )}
      />
      <div className={twMerge(skeletonStyles, "h-4 w-5/6")} />
      <div className={twMerge(skeletonStyles, "h-4 w-1/2")} />
    </div>
  );
}

/** Answers a confirmation card. Declining can say what should be different. */
type Answer = (approvalId: string, approved: boolean, reason?: string) => void;

const AnswerContext = createContext<Answer | null>(null);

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
  renderPart: (part: Message["parts"][number]) => ReactNode;
};

/** The chat with an assistant, from where they left it. */
export function Conversation<Message extends UIMessage>(
  props: ConversationProps<Message>,
) {
  return (
    <ChatNavigation key={props.api}>
      <Restore api={props.api}>
        <OpenConversation {...props} />
      </Restore>
    </ChatNavigation>
  );
}

function Restore({ api, children }: { api: string; children: ReactNode }) {
  const { chat, selected, attempt } = useNavigation();
  const dispatch = useNavigate();
  const loading = chat === "loading";
  useEffect(() => {
    if (!loading) return;
    const left = new AbortController();
    fetch(selected ? `${api}?chat=${encodeURIComponent(selected)}` : api, {
      signal: left.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`It answered ${response.status}.`);
        const chat: RestoredChat = await response.json();
        if (!left.signal.aborted) dispatch({ type: "restored", chat });
      })
      .catch(() => {
        if (!left.signal.aborted)
          dispatch({ type: "restored", chat: "failed" });
      });
    return () => left.abort();
  }, [api, loading, selected, dispatch]);

  if (chat === "loading") {
    return <ChatLoading />;
  }
  if (chat === "failed") {
    return (
      <div role="alert" className="grid justify-items-start gap-2 p-5">
        <p>Your chat couldn’t be opened.</p>
        <Button
          type="button"
          small
          onClick={() => dispatch({ type: "open", id: selected })}
        >
          Try again
        </Button>
        {selected && (
          <Button
            type="button"
            small
            onClick={() => dispatch({ type: "open" })}
          >
            Open latest chat
          </Button>
        )}
      </div>
    );
  }
  // Reset the SDK and composer even when starting another empty chat.
  return <Fragment key={attempt}>{children}</Fragment>;
}

function OpenConversation<Message extends UIMessage>({
  api,
  greeting,
  suggestions,
  failure,
  unsure,
  revisable = false,
  renderPart,
}: ConversationProps<Message>) {
  const router = useRouter();
  const { history, chat: restored } = useNavigation();
  if (typeof restored === "string")
    throw new Error("Conversation must be restored first");
  const dispatch = useNavigate();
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
  const onReload = () => dispatch({ type: "open", id });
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
        hasMessages={hasMessages}
        api={api}
        disabled={busy}
        current={id}
      />
      <div
        inert={history !== "hidden"}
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
            <AnswerContext value={answer}>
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
                            renderPart(part)
                          )}
                        </Fragment>
                      ))}
                    </div>
                  ),
                )}
                {status === "submitted" && (
                  <p className="text-soft motion-safe:animate-pulse">
                    Thinking…
                  </p>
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
                    <Button type="button" small onClick={() => regenerate()}>
                      Ask again
                    </Button>
                  </div>
                )}
              </ScrollAreaContent>
            </AnswerContext>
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

/** What the server said, if it's something they can do something about. */
function problemIn({ message }: Error) {
  try {
    const { code, error } = JSON.parse(message);
    const known: Problem[] = ["START_OVER", "MOVED_ON", "USAGE_LIMIT"];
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
      <Button type="button" small onClick={act}>
        {label}
      </Button>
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
  approvalId,
}: {
  children: ReactNode;
  confirm: string;
  dismiss: string;
  approvalId: string;
}) {
  const onAnswer = use(AnswerContext);
  if (!onAnswer) throw new Error("Approval cards require a conversation");
  return (
    <div className="rounded-2xl border border-curtain/30 bg-curtain-wash/50 p-4">
      {children}
      <div className="mt-3 flex flex-wrap gap-2">
        <PrimaryButton
          type="button"
          small
          onClick={() => onAnswer(approvalId, true)}
        >
          {confirm}
        </PrimaryButton>
        <Button type="button" small onClick={() => onAnswer(approvalId, false)}>
          {dismiss}
        </Button>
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
