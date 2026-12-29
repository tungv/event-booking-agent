import { expect, test } from "bun:test";
import { initialNavigation, navigate } from "@/components/chat-navigation";

const saved = { id: "saved", messages: [] };
const ready = navigate(initialNavigation, { type: "restored", chat: saved });

test("browsing history and retrying a failed list leave the active chat mounted", () => {
  const loading = navigate(ready, { type: "showHistory" });
  const failed = navigate(loading, { type: "historyLoaded", items: "error" });
  const retry = navigate(failed, { type: "showHistory" });
  expect(retry.history).toBe("loading");
  const items = [{ id: "saved", title: null, updated: "2026-01-01" }];
  const listed = navigate(retry, { type: "historyLoaded", items });
  expect(listed.history).toEqual(items);
  expect(navigate(listed, { type: "hideHistory" })).toEqual(ready);
});

test("retry keeps the selection, while opening latest clears it", () => {
  const selected = navigate(ready, { type: "open", id: "older" });
  const failed = navigate(selected, { type: "restored", chat: "failed" });
  const retry = navigate(failed, { type: "open", id: failed.selected });
  expect(retry.selected).toBe("older");
  expect(retry.chat).toBe("loading");
  const latest = navigate(retry, { type: "open" });
  expect(latest.selected).toBeUndefined();
  expect(latest.chat).toBe("loading");
});

test("new chat closes history without restoring the latest saved chat", () => {
  const history = navigate(ready, { type: "showHistory" });
  const fresh = navigate(history, { type: "new" });
  expect(fresh.chat).toEqual({ messages: [] });
  expect(fresh.history).toBe("hidden");
  expect(navigate(fresh, { type: "new" }).attempt).toBeGreaterThan(
    fresh.attempt,
  );
});
