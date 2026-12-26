import { expect, test } from "bun:test";
import { issueToken, readToken } from "@/lib/mcp-token";

const access = {
  storeId: "store",
  userId: "visitor",
  accountId: "account",
  owner: false,
};
const key = crypto.randomUUID();

test("MCP access is limited to the issuing store and signed scope", () => {
  const { token, expires } = issueToken(access, key);
  expect(readToken(token, key, "store")).toEqual({
    ...access,
    expires: expires.getTime(),
  });
  expect(readToken(token, key, "another")).toBeNull();
  expect(readToken(token, crypto.randomUUID(), "store")).toBeNull();
  const forged = Buffer.from(
    JSON.stringify({ ...access, owner: true, expires: expires.getTime() }),
  ).toString("base64url");
  expect(
    readToken(`${forged}.${token.split(".")[1]}`, key, "store"),
  ).toBeNull();
  for (const bad of ["", "bad", "a.b", `${token}.extra`])
    expect(readToken(bad, key, "store")).toBeNull();
});

test("MCP owner access expires after a day", () => {
  const { token, expires } = issueToken({ ...access, owner: true }, key);
  expect(readToken(token, key, "store", expires.getTime() - 1)?.owner).toBe(
    true,
  );
  expect(readToken(token, key, "store", expires.getTime())).toBeNull();
});
