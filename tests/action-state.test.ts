/** What a form gets back when its action fails. */
import { expect, test } from "bun:test";
import { DomainError } from "@/db/errors";
import { parseForm, runAction } from "@/lib/action-state";
import { idle } from "@/lib/form-state";
import { shopifyAppForm } from "@/lib/validation";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};
const typed = {
  shop: "lantern",
  clientId: "abc123",
  clientSecret: "shpss_0123456789abcdef",
};

test("a secret doesn't go back to the browser", async () => {
  const state = await runAction(
    idle,
    form(typed),
    async () => {
      throw new DomainError("NO", "No.");
    },
    { secret: ["clientSecret"] },
  );
  expect(state).toMatchObject({
    status: "error",
    values: { shop: ["lantern"], clientId: ["abc123"] },
  });
  expect(JSON.stringify(state)).not.toContain(typed.clientSecret);
});

test("an app's details are checked without repeating them", () => {
  expect(parseForm(shopifyAppForm, form(typed))).toEqual({
    ...typed,
    shop: "lantern.myshopify.com",
  });
  expect(
    parseForm(shopifyAppForm, form({ ...typed, clientSecret: " " })),
  ).toMatchObject({ clientSecret: null });
  for (const [name, value, message] of [
    ["shop", "evil.com", "isn't a shop's address"],
    ["clientId", "", "required"],
    ["clientId", typed.clientSecret, "That's the client secret"],
    ["clientId", "a b", "isn't a client ID"],
    ["clientSecret", "shpss_short", "isn't a client secret"],
    ["clientSecret", `${typed.clientSecret} x`, "isn't a client secret"],
  ]) {
    let errors: Record<string, string> = {};
    try {
      parseForm(shopifyAppForm, form({ ...typed, [name]: value }));
    } catch (error) {
      errors = (error as { fieldErrors: typeof errors }).fieldErrors;
    }
    expect(errors[name]).toContain(message);
    expect(JSON.stringify(errors)).not.toContain("shpss_");
  }
});
