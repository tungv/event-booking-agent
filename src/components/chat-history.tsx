import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";
import { useEffect } from "react";
import { chatHistorySchema } from "@/lib/chat";
import { useNavigate, useNavigation } from "./chat-navigation";
import { Icon } from "./icon";

export function History({
  api,
  disabled,
  current,
  hasMessages,
}: {
  api: string;
  disabled: boolean;
  current: string;
  hasMessages: boolean;
}) {
  const { history: items } = useNavigation();
  const dispatch = useNavigate();
  const visible = items !== "hidden";
  useEffect(() => {
    if (items !== "loading") return;
    const request = new AbortController();
    fetch(`${api}?history=1`, { cache: "no-store", signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const items = chatHistorySchema.parse(await response.json());
        if (!request.signal.aborted) dispatch({ type: "historyLoaded", items });
      })
      .catch(() => {
        if (!request.signal.aborted)
          dispatch({ type: "historyLoaded", items: "error" });
      });
    return () => request.abort();
  }, [api, items, dispatch]);
  function showHistory() {
    if (!visible || items === "error") dispatch({ type: "showHistory" });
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
          onClick={() => dispatch({ type: "hideHistory" })}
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
        {(visible || hasMessages) && (
          <button
            type="button"
            className="chat-action ml-auto"
            disabled={disabled}
            onClick={() => dispatch({ type: "new" })}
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
                        current === item.id
                          ? dispatch({ type: "hideHistory" })
                          : dispatch({ type: "open", id: item.id })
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
            <StartOver api={api} disabled={disabled} />
          )}
        </div>
      )}
    </>
  );
}

/** Clears the chat, after asking. */
function StartOver({ api, disabled }: { api: string; disabled: boolean }) {
  const dispatch = useNavigate();
  async function clear() {
    const response = await fetch(api, { method: "DELETE" });
    if (!response.ok) throw new Error("The chat couldn’t be cleared.");
    dispatch({ type: "open" });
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
