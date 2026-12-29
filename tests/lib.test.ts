import { describe, expect, test } from "bun:test";
import { areaOf, mayEnter } from "@/lib/areas";
import { buildIcs } from "@/lib/calendar";
import { formatMoney, slugify, toMinor } from "@/lib/format";
import {
  bookableUntil,
  continueDates,
  dateAt,
  datesUntil,
  repeatDates,
  toRule,
} from "@/lib/repeat";
import { search } from "@/lib/search";
import {
  fromLocalInput,
  isTimeZone,
  offsetName,
  today,
  toLocalInput,
} from "@/lib/time";
import {
  dots,
  listedZone,
  pathOf,
  pointOf,
  zoneNear,
  zones,
} from "@/lib/time-zone-map";
import { newSessionForm, sessionForm } from "@/lib/validation";

describe("store time zones", () => {
  test.each([
    ["2027-01-08T19:00", "Asia/Ho_Chi_Minh", "2027-01-08T12:00:00.000Z"],
    ["2027-01-08T19:00", "Australia/Sydney", "2027-01-08T08:00:00.000Z"],
    ["2027-07-08T19:00", "Australia/Sydney", "2027-07-08T09:00:00.000Z"],
    // Sydney's clocks go back at 03:00 on this day.
    ["2027-04-04T01:30", "Australia/Sydney", "2027-04-03T14:30:00.000Z"],
    ["2027-04-04T04:00", "Australia/Sydney", "2027-04-03T18:00:00.000Z"],
  ])("%s in %s", (local, zone, utc) => {
    const date = fromLocalInput(local, zone);
    expect(date.toISOString()).toBe(utc);
    expect(toLocalInput(date, zone)).toBe(local);
  });

  test("today depends on where you are", () => {
    // They're 25 hours apart, so it's never the same date in both.
    const [ahead, behind] = ["Pacific/Kiritimati", "Pacific/Pago_Pago"];
    expect(today(ahead)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(today(ahead) > today(behind)).toBe(true);
  });

  test("rejects nonsense", () => {
    expect(Number.isNaN(+fromLocalInput("", "UTC"))).toBe(true);
  });
});

describe("dates that repeat", () => {
  // 8 January 2027 is a Friday, and the second one of the month.
  test.each([
    ["day", 3, [], "2027-01-08 2027-01-09 2027-01-10"],
    ["week", 3, [], "2027-01-08 2027-01-15 2027-01-22"],
    // Tuesday is before Friday, so it starts the week after.
    ["week", 4, [2, 5], "2027-01-08 2027-01-12 2027-01-15 2027-01-19"],
    // Weeks end on Sunday.
    ["fortnight", 4, [0, 1], "2027-01-08 2027-01-10 2027-01-18 2027-01-22"],
    ["date", 3, [], "2027-01-08 2027-02-08 2027-03-08"],
    ["weekday", 3, [], "2027-01-08 2027-02-12 2027-03-12"],
  ] as const)("every %s, %i times, also on %j", (repeat, times, days, dates) => {
    expect(repeatDates("2027-01-08", repeat, times, [...days])).toEqual(
      dates.split(" "),
    );
  });

  test("the end of the month", () => {
    expect(repeatDates("2027-12-31", "date", 4)).toEqual([
      "2027-12-31",
      "2028-01-31",
      "2028-02-29",
      "2028-03-31",
    ]);
    // The fifth Friday, or else the last one.
    expect(repeatDates("2027-01-29", "weekday", 4)).toEqual([
      "2027-01-29",
      "2027-02-26",
      "2027-03-26",
      "2027-04-30",
    ]);
  });

  test("more of the same still counts from the first date", () => {
    const endOfMonth = toRule("2027-01-31", "date");
    const february = toRule("2027-02-28", "date");
    expect(continueDates(endOfMonth, 2, february, 3)).toEqual({
      same: true,
      dates: ["2027-02-28", "2027-03-31", "2027-04-30"],
    });
    // On the 27th it's another rule, which starts there.
    expect(
      continueDates(endOfMonth, 2, toRule("2027-02-27", "date"), 2),
    ).toEqual({ same: false, dates: ["2027-02-27", "2027-03-27"] });
  });

  test("without an end, they go on until what can be booked", () => {
    expect(bookableUntil("2027-01-08")).toBe("2027-04-08");
    expect(bookableUntil("2027-11-30")).toBe("2028-02-29");
    const rule = toRule("2027-01-08", "week");
    expect(datesUntil(rule, "2027-01-22")).toEqual([
      "2027-01-08",
      "2027-01-15",
      "2027-01-22",
    ]);
    expect(datesUntil(rule, "2027-01-28", 2)).toEqual(["2027-01-22"]);
    expect(datesUntil(rule, "2027-01-28", 3)).toEqual([]);
    expect(datesUntil(rule, "2027-01-07")).toEqual([]);
  });

  test("the days of the week are part of the rule", () => {
    // Fridays and Tuesdays. The third is a Friday again.
    const rule = toRule("2027-01-08", "week", [2]);
    expect(rule.weekdays).toEqual([2, 5]);
    expect(dateAt(rule, 3)).toBe("2027-01-15");
    const at = (date: string, days: number[]) =>
      continueDates(rule, 3, toRule(date, "week", days), 2);
    expect(at("2027-01-15", [2])).toEqual({
      same: true,
      dates: ["2027-01-15", "2027-01-19"],
    });
    expect(at("2027-01-15", [])).toEqual({
      same: false,
      dates: ["2027-01-15", "2027-01-22"],
    });
    expect(at("2027-01-14", [2]).same).toBe(false);
    // It makes no difference for the others.
    expect(toRule("2027-01-08", "day", [2]).weekdays).toEqual([]);
  });
});

describe("sessions", () => {
  const read = (form: typeof sessionForm, startsAt: string) => {
    // As text, like a form sends them.
    const values = { startsAt, duration: "90", capacity: "8" };
    const result = form("Asia/Ho_Chi_Minh").safeParse(values);
    return result.success ? result.data : result.error.issues[0].message;
  };

  test("are read where the store is", () => {
    const session = {
      startsAt: new Date("2097-01-08T12:00:00Z"),
      endsAt: new Date("2097-01-08T13:30:00Z"),
      capacity: 8,
    };
    expect(read(sessionForm, "2097-01-08T19:00")).toEqual(session);
    expect(read(newSessionForm, "2097-01-08T19:00")).toEqual(session);
  });

  test.each(["", "T19:00", "2097-01-08T"])("need all of a date: %p", (half) => {
    expect(read(sessionForm, half)).toBe("Pick a date and time.");
    expect(read(newSessionForm, half)).toBe("Pick a date and time.");
  });

  test("can only be in the past if they already were", () => {
    const past = "2020-01-08T19:00";
    expect(read(newSessionForm, past)).toBe("Pick a time in the future.");
    expect(read(sessionForm, past)).toMatchObject({ capacity: 8 });
  });
});

test("money follows the currency's own decimals", () => {
  expect(toMinor(45.5, "AUD")).toBe(4550);
  expect(toMinor(350000, "VND")).toBe(350000);
  expect(formatMoney(4550, "AUD")).toBe("$45.50");
  expect(formatMoney(350000, "VND")).toContain("350,000");
  expect(formatMoney(0, "AUD")).toBe("Free");
});

test("slugs handle Vietnamese", () => {
  expect(slugify("Phở & Đêm Sài Gòn!")).toBe("pho-dem-sai-gon");
});

describe("search", () => {
  const titles = ["Phở from scratch", "Đêm nhạc", "A cast of clay", "Cà phê"];
  const find = (query: string) => search(titles, query, (title) => title);

  test.each([
    ["pho", ["Phở from scratch"]],
    ["PHỞ", ["Phở from scratch"]],
    // The same letters, stored as separate accents.
    ["phở".normalize("NFD"), ["Phở from scratch"]],
    ["dem nhac", ["Đêm nhạc"]],
    // Someone who types the accent means it, so this isn't "cast".
    ["cà", ["Cà phê"]],
    ["yoga", []],
  ])("%s", (query, found) => {
    expect(find(query)).toEqual(found);
  });

  test("puts the best match first", () => {
    expect(find("a clay cast")[0]).toBe("A cast of clay");
  });

  test("has everything when there are no words", () => {
    expect(find("")).toEqual(titles);
    expect(find("?!")).toEqual(titles);
  });
});

test("calendar files escape and fold text", () => {
  const ics = buildIcs({
    uid: "1@test",
    title: "Clay, wheels; and more",
    description: `Line one\nLine two ${"é".repeat(80)}`,
    location: "1 Main St, Sydney",
    url: "https://example.com",
    startsAt: new Date("2027-01-08T12:00:00Z"),
    endsAt: new Date("2027-01-08T14:00:00Z"),
    cancelled: false,
    updatedAt: new Date("2026-12-23T00:00:00Z"),
  });
  expect(ics).toContain("SUMMARY:Clay\\, wheels\\; and more\r\n");
  expect(ics).toContain("DTSTART:20270108T120000Z\r\n");
  expect(ics).toContain("Line one\\nLine two");
  for (const line of ics.split("\r\n")) {
    expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  }
});

describe("dates that repeat", () => {
  // 8 January 2027 is a Friday, and the second one of the month.
  test.each([
    ["day", 3, [], "2027-01-08 2027-01-09 2027-01-10"],
    ["week", 3, [], "2027-01-08 2027-01-15 2027-01-22"],
    // Tuesday is before Friday, so it starts the week after.
    ["week", 4, [2, 5], "2027-01-08 2027-01-12 2027-01-15 2027-01-19"],
    // Weeks end on Sunday.
    ["fortnight", 4, [0, 1], "2027-01-08 2027-01-10 2027-01-18 2027-01-22"],
    ["date", 3, [], "2027-01-08 2027-02-08 2027-03-08"],
    ["weekday", 3, [], "2027-01-08 2027-02-12 2027-03-12"],
  ] as const)("every %s, %i times, also on %j", (repeat, times, days, dates) => {
    expect(repeatDates("2027-01-08", repeat, times, [...days])).toEqual(
      dates.split(" "),
    );
  });

  test("the end of the month", () => {
    expect(repeatDates("2027-12-31", "date", 4)).toEqual([
      "2027-12-31",
      "2028-01-31",
      "2028-02-29",
      "2028-03-31",
    ]);
    // The fifth Friday, or else the last one.
    expect(repeatDates("2027-01-29", "weekday", 4)).toEqual([
      "2027-01-29",
      "2027-02-26",
      "2027-03-26",
      "2027-04-30",
    ]);
  });
});

describe("what the proxy guards", () => {
  test.each([
    ["/s/clay/admin", "admin"],
    ["/s/clay/admin/bookings", "admin"],
    ["/s/clay/%61dmin", "admin"],
    ["/s/clay/ADMIN/events", "admin"],
    ["/s/clay/admin.rsc", "admin"],
    ["/s/clay/bookings/1/calendar.ics", "account"],
    ["/s/clay/support", "support"],
  ])("%s", (path, kind) => {
    expect(areaOf(path)).toEqual({ store: "clay", kind } as never);
  });

  test("leaves public pages alone", () => {
    for (const path of ["/", "/s/clay", "/s/admin", "/s/clay/events/admin"]) {
      expect(areaOf(path)).toBeNull();
    }
  });

  test("only staff enter the back office", () => {
    const admin = { store: "clay", kind: "admin" } as const;
    expect(mayEnter(admin, "owner")).toBe(true);
    expect(mayEnter(admin, "staff")).toBe(true);
    expect(mayEnter(admin, "customer")).toBe(false);
    expect(mayEnter(admin, undefined)).toBe(false);
  });
});

describe("time zone map", () => {
  test("the server accepts every zone on it", () => {
    expect(zones.filter((zone) => !isTimeZone(zone))).toEqual([]);
  });

  test("pointing at a dot finds its zone", () => {
    const wrong = [...dots].filter(
      ([dot, zone]) => zoneNear(...pointOf(dot)) !== zone,
    );
    expect(wrong).toEqual([]);
    // The middle of the Atlantic.
    expect(zoneNear(103, 47)).toBeUndefined();
  });

  test("only Antarctica is missing", () => {
    const missing = zones.filter((zone) => !pathOf(zone));
    expect(missing.length).toBeGreaterThan(0);
    expect(missing.every((zone) => zone.startsWith("Antarctica/"))).toBe(true);
  });

  test("a browser can report an old name", () => {
    expect(listedZone("Asia/Saigon")).toBe("Asia/Ho_Chi_Minh");
    expect(listedZone("Europe/Kiev")).toBe("Europe/Kyiv");
    expect(listedZone("Asia/Tokyo")).toBe("Asia/Tokyo");
    expect(listedZone("UTC")).toBeNull();
  });

  test("offsets", () => {
    expect(offsetName("Asia/Kolkata")).toBe("GMT+5:30");
    expect(offsetName("Asia/Atlantis")).toBe("");
  });
});

test("series stop at the last representable calendar year", () => {
  for (const mode of ["day", "week", "fortnight", "date", "weekday"] as const) {
    expect(repeatDates("9999-12-31", mode, 2)).toEqual(["9999-12-31"]);
  }
});
