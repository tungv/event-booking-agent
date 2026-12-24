/**
 * Creates two demo stores. It goes through the app's own data layer, so the
 * same rules apply. Stores that already exist are left alone.
 *
 *   bun run db:seed
 */
import { put } from "@vercel/blob";
import { joinStore } from "@/data/accounts";
import { createBooking, resolveBooking } from "@/data/bookings";
import {
  addMedia,
  addSession,
  createEvent,
  getAvailability,
} from "@/data/events";
import { createHost, listHosts } from "@/data/hosts";
import { createStore } from "@/data/stores";
import { DomainError } from "@/db/errors";
import { slugify } from "@/lib/format";
import { fromLocalInput } from "@/lib/time";
import { type DemoStore, demo, guests } from "./demo-stores";
import { renderPoster } from "./posters";

function localDate(daysAhead: number, timeZone: string): string {
  const date = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(date);
}

async function seedStore({ store, hosts, events }: DemoStore) {
  const staff = {
    storeId: await createStore("seed_owner", store),
    userId: "seed_owner",
  };
  await joinStore(staff, { name: "Demo owner", email: "owner@example.com" });
  for (const host of hosts) await createHost(staff, host);
  const hostIds = new Map(
    (await listHosts(staff)).map((host) => [host.name, host.id]),
  );

  for (const seed of events) {
    const slug = slugify(seed.title);
    const eventId = await createEvent(
      staff,
      {
        slug,
        title: seed.title,
        summary: seed.summary,
        description: seed.description,
        location: seed.location,
        priceMinor: seed.priceMinor,
        status: "published",
      },
      seed.hosts.map((name) => hostIds.get(name) ?? ""),
    );
    const blob = await put(
      `stores/${staff.storeId}/events/${eventId}/${slug}.webp`,
      await renderPoster(seed.poster),
      { access: "public", addRandomSuffix: true, contentType: "image/webp" },
    );
    await addMedia(staff, eventId, [{ url: blob.url, alt: seed.title }]);

    for (const [days, time] of seed.sessions) {
      const startsAt = fromLocalInput(
        `${localDate(days, store.timezone)}T${time}`,
        store.timezone,
      );
      const endsAt = new Date(startsAt.getTime() + seed.minutes * 60_000);
      await addSession(staff, eventId, {
        startsAt,
        endsAt,
        capacity: seed.capacity,
      });
    }
    const first = (await getAvailability(staff)).find(
      (session) => session.eventId === eventId,
    );
    if (!first) continue;
    for (const [index, seats] of seed.booked.entries()) {
      const guest = {
        storeId: staff.storeId,
        userId: `seed_guest_${index}`,
      };
      const accountId = await joinStore(guest, guests[index]);
      const booking = await createBooking(guest, accountId, {
        sessionId: first.sessionId,
        seats,
        note: "",
      });
      // Leaves the last guest's booking waiting, so the queue isn't empty.
      if (index < seed.booked.length - 1) {
        await resolveBooking(staff, booking.id, "accept", "");
      }
    }
  }
}

await Promise.all(
  demo.map(async (entry) => {
    try {
      await seedStore(entry);
      console.log(`Created ${entry.store.name}`);
    } catch (error) {
      if (error instanceof DomainError && error.code === "stores_slug_unique") {
        console.log(`${entry.store.name} already exists`);
      } else {
        throw error;
      }
    }
  }),
);
process.exit(0);
