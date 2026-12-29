import { expect, test } from "bun:test";
import { chatHistorySchema } from "@/lib/chat";

test("history accepts an empty list and untitled chats", () => {
  const list = [{ id: "a", title: null, updated: "2026-12-29T12:00:00Z" }];
  expect(chatHistorySchema.parse([])).toEqual([]);
  expect(chatHistorySchema.parse(list)).toEqual(list);
});

test("history rejects a restored chat or malformed rows before rendering", () => {
  for (const data of [
    { messages: [] },
    [null],
    [{ id: "a", title: {}, updated: "2026-12-29T12:00:00Z" }],
  ]) {
    expect(chatHistorySchema.safeParse(data).success).toBe(false);
  }
});
