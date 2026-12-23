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
import { type Poster, renderPoster } from "./posters";

type SeedEvent = {
  title: string;
  summary: string;
  description: string;
  location: string;
  priceMinor: number;
  poster: Poster;
  hosts: string[];
  minutes: number;
  capacity: number;
  /** Days from today, and the local start time. */
  sessions: [number, string][];
  /** Seats already booked in the first session. */
  booked: number[];
};

type SeedStore = {
  store: Parameters<typeof createStore>[1];
  hosts: { name: string; title: string; bio: string }[];
  events: SeedEvent[];
};

const demo: SeedStore[] = [
  {
    store: {
      slug: "saigon-supper-club",
      name: "Saigon Supper Club",
      tagline: "Small tables, long dinners and hands-on classes in District 3.",
      timezone: "Asia/Ho_Chi_Minh",
      currency: "VND",
    },
    hosts: [
      {
        name: "Mai Phạm",
        title: "chef",
        bio: "Mai cooked in hotel kitchens for twelve years before she started serving her grandmother’s recipes at one long table.",
      },
      {
        name: "Quang Lê",
        title: "coffee roaster",
        bio: "Quang buys from four farms around Đà Lạt and roasts in the back room of the club.",
      },
    ],
    events: [
      {
        title: "Phở from scratch",
        summary: "Make the broth, cut the noodles, eat the result.",
        description:
          "Good phở starts the night before. Mai begins with a broth that has already been simmering for ten hours, then shows you how she got there: which bones, how to char the ginger, and when to add the star anise.\n\nYou’ll cut fresh noodles, slice the beef and build your own bowl. We eat together at the end.\n\nThe class is in English and Vietnamese. Tell us about allergies when you book.",
        location: "42 Võ Văn Tần, District 3",
        priceMinor: 850000,
        poster: "bowls",
        hosts: ["Mai Phạm"],
        minutes: 180,
        capacity: 10,
        sessions: [
          [4, "09:30"],
          [11, "09:30"],
          [18, "16:00"],
        ],
        booked: [3, 4, 1],
      },
      {
        title: "Phin coffee workshop",
        summary: "Roast, grind and brew Vietnamese coffee four ways.",
        description:
          "Quang roasts a small batch while you watch, and then it’s your turn with the phin: black, with condensed milk, with coconut, and with egg.\n\nYou take home a phin and 200 g of the beans you roasted.",
        location: "42 Võ Văn Tần, District 3",
        priceMinor: 450000,
        poster: "coffee",
        hosts: ["Quang Lê"],
        minutes: 120,
        capacity: 8,
        sessions: [
          [6, "14:00"],
          [13, "14:00"],
        ],
        booked: [4, 4],
      },
      {
        title: "Lantern-lit rooftop dinner",
        summary: "Six courses from the central coast, outdoors.",
        description:
          "Dishes from Huế and Hội An on the roof, once it has cooled down: bánh bèo, grilled squid, cao lầu and a few surprises.\n\nThere’s a vegetarian menu if you ask for it in your booking note. If it rains we move downstairs.",
        location: "Rooftop, 42 Võ Văn Tần, District 3",
        priceMinor: 1200000,
        poster: "lanterns",
        hosts: ["Mai Phạm", "Quang Lê"],
        minutes: 210,
        capacity: 24,
        sessions: [
          [9, "18:30"],
          [23, "18:30"],
        ],
        booked: [2, 6],
      },
    ],
  },
  {
    store: {
      slug: "harbour-clay-studio",
      name: "Harbour Clay Studio",
      tagline:
        "Pottery classes in Balmain, for people who get their hands dirty.",
      timezone: "Australia/Sydney",
      currency: "AUD",
    },
    hosts: [
      {
        name: "Ros Whitlam",
        title: "potter",
        bio: "Ros has taught wheel throwing for twenty years and still keeps the first wonky bowl she made.",
      },
      {
        name: "Theo Anders",
        title: "ceramic technician",
        bio: "Theo mixes the glazes and looks after the kilns. Ask him about ash.",
      },
    ],
    events: [
      {
        title: "First time on the wheel",
        summary: "Centre, open and pull your first two pots.",
        description:
          "For complete beginners. Ros takes six people at a time, so you get your own wheel and plenty of help.\n\nYou’ll make two pieces. We fire and glaze them, and they’re ready to collect three weeks later. Wear something you don’t mind getting clay on.",
        location: "7 Darling Street, Balmain",
        priceMinor: 9500,
        poster: "wheel",
        hosts: ["Ros Whitlam"],
        minutes: 150,
        capacity: 6,
        sessions: [
          [3, "10:00"],
          [10, "10:00"],
          [17, "13:30"],
        ],
        booked: [2, 2],
      },
      {
        title: "Glazing afternoon",
        summary: "Bring a bisque-fired pot, or pick one of ours.",
        description:
          "Theo sets out twelve of the studio’s glazes and explains what each does in the kiln. Dip, pour or brush two pieces, and see how they turned out a week later.\n\nBisque-fired mugs are available for $12 each.",
        location: "7 Darling Street, Balmain",
        priceMinor: 6500,
        poster: "glaze",
        hosts: ["Theo Anders"],
        minutes: 120,
        capacity: 12,
        sessions: [
          [5, "14:00"],
          [19, "14:00"],
        ],
        booked: [1, 3],
      },
      {
        title: "Kiln opening",
        summary: "See a month of work come out of the wood kiln.",
        description:
          "Nobody knows exactly what a wood firing has done until the door comes off. Join us for the unpacking, a drink, and first pick of the pieces that are for sale.\n\nFree, but the yard is small, so please book.",
        location: "Studio yard, 7 Darling Street, Balmain",
        priceMinor: 0,
        poster: "kiln",
        hosts: ["Ros Whitlam", "Theo Anders"],
        minutes: 90,
        capacity: 30,
        sessions: [[14, "17:30"]],
        booked: [2, 4, 1],
      },
    ],
  },
];

const guests = [
  { name: "Linh Trần", email: "linh@example.com" },
  { name: "Daniel Osei", email: "daniel@example.com" },
  { name: "Priya Nair", email: "priya@example.com" },
];

function localDate(daysAhead: number, timeZone: string): string {
  const date = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(date);
}

async function seedStore({ store, hosts, events }: SeedStore) {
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
