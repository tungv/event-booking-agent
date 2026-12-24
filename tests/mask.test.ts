import { describe, expect, test } from "bun:test";
import { maskFor } from "@/lib/mask";

const mask = maskFor({ name: "Linh Trần", storeName: "Harbour Clay" });

describe("masking", () => {
  test.each([
    ["I'm Linh Trần", "I'm [customer]"],
    [
      "linh here, or LINH TRAN on my card",
      "[customer] here, or [customer] on my card",
    ],
    ["All set, Linh.", "All set, [customer]."],
    ["Mail linh.tran+x@mail.example.com.au please", "Mail [email] please"],
    ["Call +84 90 123 45 67 or 0412 345 678.", "Call [phone] or [phone]."],
    ["(03) 9123 4567", "[phone]"],
    [
      "Decomposed: Linh Tra\u0302\u0300n".normalize("NFD"),
      "Decomposed: [customer]",
    ],
  ])("%s", (text, expected) => {
    expect(mask(text)).toBe(expected);
  });

  test("leaves what's needed to find a fault", () => {
    for (const text of [
      "Fri, 25 Dec 2026, 2:25 pm – 3:25 pm",
      "2026-12-25T07:25:00.000Z",
      "₫900,000 or $90.00 for 12 seats",
      "Booking 8B635597, or 04123456",
      "0a1b2c3d-0123-4567-8901-0123456789ab",
      "Linhs and Tranquil are other words",
    ]) {
      expect(mask(text)).toBe(text);
    }
  });

  test("a short name isn't every word that looks like it", () => {
    const an = maskFor({ name: "An Vo", storeName: "Clay" });
    expect(an("An wants an event")).toBe("[customer] wants an event");
  });

  test("a name that's also the store's stays readable", () => {
    const own = maskFor({ name: "Simon Vu", storeName: "Simon" });
    expect(own("Simon's first event, for Simon Vu")).toBe(
      "Simon's first event, for [customer]",
    );
  });

  test("a huge message doesn't hold up the server", () => {
    const started = performance.now();
    mask("a".repeat(200_000));
    mask("0 ".repeat(100_000));
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("works for someone without a name", () => {
    const nobody = maskFor({ name: "", storeName: "Clay" });
    expect(nobody("Hello a@b.co")).toBe("Hello [email]");
  });
});
