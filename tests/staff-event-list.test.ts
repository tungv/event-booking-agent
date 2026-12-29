import { expect, test } from "bun:test";
import {
  createEvent,
  listStaffEventRows,
  type StaffEventView,
} from "@/data/events";
import { createWorld, destroyWorlds } from "../evals/world";

test("staff event sorting and filters use one total per event even with multiple hosts", async () => {
  const world = await createWorld();
  try {
    const { tenant } = world.staff;
    const startsAt = new Date(Date.now() + 86400000);
    const id = await createEvent(
      tenant,
      {
        title: "Dinner for two",
        slug: "dinner-for-two",
        summary: "",
        description: "",
        location: "",
        priceMinor: 0,
        status: "draft",
      },
      [world.hostId("mai"), world.hostId("quang")],
      [{ startsAt, endsAt: new Date(+startsAt + 3600000), capacity: 12 }],
    );
    const view: StaffEventView = {
      page: 1,
      size: 25,
      q: "",
      filter: "",
      column: "booked",
      direction: "descending",
    };
    const rows = await listStaffEventRows(tenant, view);
    expect(rows.map((row) => row.booked)).toEqual([18, 1, 0, 0, 0]);
    expect(
      await listStaffEventRows(tenant, {
        ...view,
        q: "le   dinneR",
        filter: "draft",
      }),
    ).toMatchObject([{ id, capacity: 12, sessions: 1 }]);
    expect(
      await listStaffEventRows(tenant, {
        ...view,
        q: "dinner",
        filter: "published",
      }),
    ).toMatchObject([{ title: "Lantern-lit rooftop dinner" }]);
    expect(await listStaffEventRows(tenant, { ...view, q: "%" })).toEqual([]);
  } finally {
    await destroyWorlds([world.store.id]);
  }
});
