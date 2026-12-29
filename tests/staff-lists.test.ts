import { expect, test } from "bun:test";
import { joinStore, listAccounts } from "@/data/accounts";
import { createBookings, listBookingsForStaff } from "@/data/bookings";
import { createHost, listHosts } from "@/data/hosts";
import { staffListView } from "@/lib/staff-list";
import { createWorld, destroyWorlds } from "../evals/world";

test("unknown and repeated list parameters fall back to allowed values", () => {
  expect(
    staffListView(
      {
        page: "-1",
        size: ["10", "50"],
        sort: "unknown",
        direction: "desc",
        q: ["a", "b"],
        role: "admin",
      },
      ["name", "role"],
      ["staff"],
      "role",
    ),
  ).toEqual({
    column: "name",
    direction: "ascending",
    filter: "",
    page: 1,
    size: 25,
    q: "",
  });
});

test("the booking queue finds later dates even when only one reference matches", async () => {
  const world = await createWorld();
  try {
    const { tenant, accountId } = world.customer;
    const made = await createBookings(tenant, accountId, {
      sessionIds: [world.sessionId("coffee", 1), world.sessionId("coffee", 2)],
      seats: 1,
      note: "",
    });
    const list = staffListView({ sort: "session", direction: "descending" }, [
      "created",
      "session",
    ]);
    const rows = await listBookingsForStaff(world.staff.tenant, "review", list);
    expect(
      rows
        .filter((row) => made.some((item) => item.id === row.id))
        .map((row) => row.id),
    ).toEqual([made[1].id, made[0].id]);
    for (const [index, item] of made.entries()) {
      const matches = await listBookingsForStaff(world.staff.tenant, "review", {
        ...list,
        q: item.reference.toLowerCase(),
      });
      expect(matches).toMatchObject([{ id: item.id, later: index === 0 }]);
    }
  } finally {
    await destroyWorlds([world.store.id]);
  }
});

test("host assignments and account roles combine with staff search", async () => {
  const world = await createWorld();
  try {
    const { tenant } = world.staff;
    const hostView = staffListView(
      { q: "QUANG", filter: "unassigned" },
      ["events"],
      ["unassigned", "assigned"],
    );
    expect(await listHosts(tenant, hostView)).toMatchObject([
      { name: "Quang Lê", events: 0 },
    ]);
    expect(
      await listHosts(tenant, { ...hostView, filter: "assigned" }),
    ).toEqual([]);
    const accounts = await listAccounts(
      tenant,
      staffListView(
        { filter: "customer", direction: "descending" },
        ["bookings"],
        ["customer"],
      ),
    );
    expect(accounts.length).toBeGreaterThan(0);
    expect(accounts.every((row) => row.role === "customer")).toBe(true);
    expect(accounts.map((row) => row.bookings)).toEqual(
      accounts.map((row) => row.bookings).sort((a, b) => b - a),
    );
  } finally {
    await destroyWorlds([world.store.id]);
  }
});

test("staff pages count only matches and break sort ties by ID", async () => {
  const world = await createWorld();
  try {
    const { tenant } = world.staff;
    for (let i = 0; i < 7; i++) {
      await createHost(tenant, {
        name: "Visiting host",
        title: "Speaker",
        bio: "",
      });
    }
    const view = staffListView({ q: "visiting", size: "5" }, ["events"]);
    const first = await listHosts(tenant, view);
    const second = await listHosts(tenant, { ...view, page: 2 });
    expect(first).toHaveLength(5);
    expect(second).toHaveLength(2);
    const rows = [...first, ...second];
    expect(rows.every((row) => row.matchCount === 7)).toBe(true);
    const ids = rows.map((row) => row.id);
    expect(new Set(ids).size).toBe(7);
    expect(ids).toEqual(ids.toSorted());
    expect(await listHosts(tenant, { ...view, page: 3 })).toEqual([]);
    expect(await listHosts(tenant)).toHaveLength(9);
  } finally {
    await destroyWorlds([world.store.id]);
  }
});

test("staff search matches words across fields and keeps identifiers literal", async () => {
  const world = await createWorld();
  try {
    const { tenant } = world.staff;
    expect(
      await listBookingsForStaff(
        tenant,
        "all",
        staffListView({ q: "cofee   tran" }, ["created"]),
      ),
    ).toMatchObject([{ reference: world.neighbour }]);
    expect(
      await listHosts(tenant, staffListView({ q: "roaster le" }, ["name"])),
    ).toMatchObject([{ name: "Quang Lê" }]);
    expect(
      await listAccounts(tenant, staffListView({ q: "tran linh" }, ["name"])),
    ).toMatchObject([{ name: "Linh Trần" }]);
    expect(
      await listAccounts(
        tenant,
        staffListView({ q: "linh@exampl.com" }, ["name"]),
      ),
    ).toEqual([]);
    await joinStore(
      { ...tenant, userId: crypto.randomUUID() },
      { name: "Aardvark", email: "other-linh@example.com" },
    );
    expect(
      (
        await listAccounts(
          tenant,
          staffListView({ q: "LINH@example.com" }, ["name"]),
        )
      ).map((row) => row.email),
    ).toEqual(["linh@example.com", "other-linh@example.com"]);
  } finally {
    await destroyWorlds([world.store.id]);
  }
});
