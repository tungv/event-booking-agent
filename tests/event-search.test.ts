import { expect, test } from "bun:test";
import { createEventSearch } from "@/agent/event-search";

const text = (s: string) => s;
test("fusion ranks agreement first and includes lexical-only and semantic-only results", async () => {
  const rank = createEventSearch(async () => [
    [1, 0],
    [0, 1],
    [0.8, 0.6],
    [1, 0],
    [0, -1],
  ]);
  expect(
    await rank(
      ["Phở", "Pho class", "Vietnamese noodle soup", "Pottery"],
      "pho",
      text,
    ),
  ).toEqual(["Pho class", "Phở", "Vietnamese noodle soup"]);
});
test("empty and oversized catalogs, browsing and failures preserve lexical behavior", async () => {
  let calls = 0;
  const rank = createEventSearch(async () => {
    calls++;
    throw Error("offline");
  });
  expect(await rank([], "pho", text)).toEqual([]);
  expect(await rank(["Pottery", "Phở"], "", text)).toEqual(["Pottery", "Phở"]);
  expect(
    await rank([...Array(64).fill("Pottery"), "Phở"], "pho", text),
  ).toEqual(["Phở"]);
  expect(calls).toBe(0);
  expect(await rank(["Pottery", "Phở"], "pho", text)).toEqual(["Phở"]);
  expect(calls).toBe(1);
});
test("only public text is cached and only the current catalog is ranked", async () => {
  const batches: string[][] = [];
  const rank = createEventSearch(async (texts) => {
    batches.push(texts);
    return texts.map(() => [1, 0]);
  });
  await rank(["A", "B"], "query", text);
  expect(await rank(["B", "C"], "query", text)).toEqual(["B", "C"]);
  expect(batches).toEqual([
    ["query", "A", "B"],
    ["query", "C"],
  ]);
});
test("malformed embeddings cannot displace a lexical match", async () => {
  const rank = createEventSearch(async () => [[1, 0], [1, 0], [0]]);
  expect(await rank(["Red", "Blue"], "blue", text)).toEqual(["Blue"]);
});
