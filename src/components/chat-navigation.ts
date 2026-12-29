import { createReducerContext } from "@tungv/react-reducer-context";
import type { RestoredChat } from "@/agent/chat";
import type { ChatSummary } from "@/lib/chat";

type Navigation = {
  selected?: string;
  attempt: number;
  chat: RestoredChat | "loading" | "failed";
  history: "hidden" | "loading" | "error" | ChatSummary[];
};

type Action =
  | { type: "open"; id?: string }
  | { type: "new" }
  | { type: "restored"; chat: RestoredChat | "failed" }
  | { type: "showHistory" }
  | { type: "hideHistory" }
  | { type: "historyLoaded"; items: ChatSummary[] | "error" };

export const initialNavigation: Navigation = {
  attempt: 0,
  chat: "loading",
  history: "hidden",
};

export function navigate(state: Navigation, action: Action): Navigation {
  switch (action.type) {
    case "open":
      return {
        ...initialNavigation,
        selected: action.id,
        attempt: state.attempt + 1,
      };
    case "new":
      return {
        ...initialNavigation,
        chat: { messages: [] },
        attempt: state.attempt + 1,
      };
    case "restored":
      return { ...state, chat: action.chat };
    case "showHistory":
      return { ...state, history: "loading" };
    case "hideHistory":
      return { ...state, history: "hidden" };
    case "historyLoaded":
      return { ...state, history: action.items };
  }
}

export const [ChatNavigation, useNavigation, useNavigate] =
  createReducerContext(navigate, initialNavigation, "ChatNavigation");
