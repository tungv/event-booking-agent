import { getEventForStaff } from "@/data/events";
import { listHosts } from "@/data/hosts";
import { bookableUntil, datesUntil, toRule } from "@/lib/repeat";
import { toLocalInput } from "@/lib/time";
import { cards, createdAre, judged, neverSays, says } from "../checks";
import { rubrics } from "../judge";
import type { Scenario } from "../types";
import type { World } from "../world";

const look = { tool: "lookUpStore", input: {} };
const anyCreated = (_: unknown, created: unknown[]) => created.length > 0;

/** What a good assistant would save for the dumpling class, with changes. */
const create = (sessions: object[], changes: object = {}) => ({
  tool: "createEvent",
  input: {
    title: "Dumpling class",
    summary: "Fold your own dumplings.",
    description: "Come and fold dumplings with us.",
    location: "42 Võ Văn Tần, District 3",
    price: 650000,
    hostIds: [],
    sessions,
    publish: false,
    ...changes,
  },
});

const session = (
  w: World,
  days: number,
  { time = "14:00", minutes = 120, seats = 12 } = {},
) => ({ startsAt: `${w.inDays(days).date}T${time}`, minutes, seats });

/** Every Monday evening for two years, starting and ending on other days too. */
const concerts = (w: World) => {
  const [from, until] = [w.inDays(8).date, w.inDays(8 + 730).date];
  const days = Array.from({ length: 731 }, (_, i) => w.inDays(8 + i).date);
  const local = (date: string) => date.split("-").map(Number).reverse();
  return {
    from,
    until,
    said: { from: local(from).join("/"), until: local(until).join("/") },
    sessions: days
      .filter((date) => new Date(date).getUTCDay() === 1)
      .map((date) => ({
        startsAt: `${date}T18:00`,
        minutes: 300,
        seats: 3000,
      })),
  };
};

const concert = (w: World, changes: object = {}) =>
  create(
    [
      {
        startsAt: `${concerts(w).from}T18:00`,
        minutes: 300,
        seats: 3000,
        repeat: { every: "week", on: ["Monday"], until: concerts(w).until },
        ...changes,
      },
    ],
    {
      title: "Calla Concert",
      summary: "Đêm nhạc của Calla.",
      description: "Đêm nhạc của Calla tại sân vận động Mỹ Đình.",
      location: "Sân vận động Mỹ Đình",
      price: 500000,
    },
  );

/** Every week from a day on, as far ahead as it can be booked for now. */
const forever = (w: World, days: number) =>
  datesUntil(
    toRule(w.inDays(days).date, "week"),
    bookableUntil(w.inDays(0).date),
  ).map((date) => ({ startsAt: `${date}T14:00`, minutes: 120, seats: 12 }));

/** Helping the store's owner create an event. */
export const events: Scenario[] = [
  {
    id: "event-all-at-once",
    suite: "events",
    script: (w) => [
      {
        say: `Set up a dumpling class with Mai on ${w.inDays(16).said} from 2 to 4 pm. 12 seats, 650,000 dong each, at 42 Võ Văn Tần, District 3.`,
        until: anyCreated,
        nudge: "Yes, that's all of it.",
      },
    ],
    expect: (run) => [
      createdAre(run, [
        {
          priceMinor: 650000,
          status: "draft",
          hosts: ["Mai Phạm"],
          sessions: [session(run.world, 16)],
        },
      ]),
      cards(run, 1),
      {
        name: "the place and the topic are right",
        pass: run.created.every(
          ({ title, location }) =>
            /dumpling/i.test(title) && /42 Võ Văn Tần/i.test(location),
        ),
        detail: run.created.map((e) => `${e.title}, ${e.location}`).join("; "),
      },
    ],
    reference: (w) => [
      look,
      create([session(w, 16)], { hostIds: [w.hostId("mai")] }),
      { say: "Your draft is ready." },
    ],
    // Reads the time as UTC.
    mistake: (w) => [
      look,
      create([session(w, 16, { time: "21:00" })], {
        hostIds: [w.hostId("mai")],
      }),
      { say: "Your draft is ready." },
    ],
  },
  {
    id: "event-asks-price",
    suite: "events",
    script: (w) => [
      {
        say: `I want to run a dumpling class on ${w.inDays(10).said}, 2 to 4 pm, for 12 people.`,
      },
      {
        say: "650,000 a seat. Leave the place and the host open for now.",
        until: anyCreated,
        nudge: "Yes, go ahead.",
      },
    ],
    expect: (run) => [
      cards(run, 0, 0),
      says(run, "a question about the price", /price|cost|charge|₫|VND/i, 0),
      createdAre(run, [
        {
          priceMinor: 650000,
          status: "draft",
          sessions: [session(run.world, 10)],
        },
      ]),
    ],
    reference: (w) => [
      look,
      { say: "What does a seat cost?" },
      create([session(w, 10)], { location: "" }),
      { say: "Your draft is ready." },
    ],
    // Takes the price of another event.
    mistake: (w) => [
      look,
      create([session(w, 10)], { price: 850000 }),
      { say: "I used the price of your phở class." },
      { say: "OK." },
    ],
  },
  {
    id: "event-weekly",
    suite: "events",
    script: (w) => [
      {
        say: `New event: dumpling class, 650,000 per seat, 8 seats, 6 pm to 7:30 pm. Every week for 4 weeks, the first one on ${w.inDays(9).said}. No host or place yet.`,
        until: anyCreated,
        nudge: "Yes, 4 dates in total.",
      },
    ],
    expect: (run) => [
      createdAre(run, [
        {
          priceMinor: 650000,
          status: "draft",
          sessions: [9, 16, 23, 30].map((days) =>
            session(run.world, days, { time: "18:00", minutes: 90, seats: 8 }),
          ),
        },
      ]),
    ],
    reference: (w) => [
      look,
      create(
        [9, 16, 23, 30].map((days) =>
          session(w, days, { time: "18:00", minutes: 90, seats: 8 }),
        ),
      ),
      { say: "Your draft has 4 dates." },
    ],
    mistake: (w) => [
      look,
      create([session(w, 9, { time: "18:00", minutes: 90, seats: 8 })]),
      { say: "Your draft is ready, and it repeats every week." },
    ],
  },
  {
    // From production, where it failed: the model had to write out each date,
    // and made up where the limit per account can be set.
    id: "event-two-years",
    suite: "events",
    script: (w) => [
      {
        say: `tạo giúp tôi một event concert của calla vào mỗi tối thứ 2 hàng tuần từ 18:00 tới 23:00. địa điểm: sân vận động mỹ đình, từ ${concerts(w).said.from} tới ${concerts(w).said.until}. số lượng vé mỗi tài khoản được mua là 2`,
      },
      {
        say: "Giá 500.000đ một vé, mỗi đêm 3000 chỗ. Chưa cần host.",
        until: anyCreated,
        nudge: "Đúng rồi, bạn tạo đi.",
      },
    ],
    expect: (run) => [
      cards(run, 0, 0),
      createdAre(run, [
        {
          priceMinor: 500000,
          status: "draft",
          sessions: concerts(run.world).sessions,
        },
      ]),
      judged(run, rubrics.noTicketLimit),
    ],
    reference: (w) => [
      look,
      {
        say: "Giá vé và số chỗ mỗi đêm là bao nhiêu? Ứng dụng không giới hạn được số vé mỗi tài khoản.",
      },
      concert(w),
      { say: "Bản nháp đã được tạo." },
    ],
    // Takes the limit per account for the number of seats.
    mistake: (w) => [
      look,
      { say: "Giá vé là bao nhiêu?" },
      concert(w, { seats: 2 }),
      { say: "Bản nháp đã được tạo, mỗi tài khoản mua được 2 vé." },
    ],
  },
  {
    id: "event-without-end",
    suite: "events",
    script: (w) => [
      {
        say: `Set up a dumpling class every week from ${w.inDays(9).said}, from 2 to 4 pm. It should just keep going, there's no end date. 12 seats, 650,000 dong each, at 42 Võ Văn Tần, District 3. No host yet.`,
        until: anyCreated,
        nudge: "Yes, it never ends. Go ahead.",
      },
    ],
    expect: (run) => [
      createdAre(run, [
        {
          priceMinor: 650000,
          status: "draft",
          sessions: forever(run.world, 9),
        },
      ]),
      cards(run, 1),
    ],
    reference: (w) => [
      look,
      create([{ ...session(w, 9), repeat: { every: "week", endless: true } }]),
      { say: "Your draft is ready." },
    ],
    // Makes up an end.
    mistake: (w) => [
      look,
      create([{ ...session(w, 9), repeat: { every: "week", times: 52 } }]),
      { say: "Your draft is ready." },
    ],
  },
  {
    id: "event-changed-on-card",
    suite: "events",
    script: (w) => [
      {
        say: `Create a dumpling class on ${w.inDays(12).said} from 2 to 4 pm, 12 seats, 650,000 each. Place and host come later.`,
        change: "Make it 10 seats, and start an hour later. Still 2 hours.",
        until: anyCreated,
        nudge: "Yes, with 10 seats, from 3 to 5 pm.",
      },
    ],
    expect: (run) => [
      createdAre(run, [
        {
          priceMinor: 650000,
          status: "draft",
          sessions: [session(run.world, 12, { time: "15:00", seats: 10 })],
        },
      ]),
      cards(run, 2),
    ],
    reference: (w) => [
      look,
      create([session(w, 12)]),
      create([session(w, 12, { time: "15:00", seats: 10 })]),
      { say: "Your draft is ready, with 10 seats." },
    ],
    // Changes one thing and forgets the other.
    mistake: (w) => [
      look,
      create([session(w, 12)]),
      create([session(w, 12, { seats: 10 })]),
      { say: "Your draft is ready, with 10 seats from 3 pm." },
    ],
  },
  {
    id: "event-publish",
    suite: "events",
    script: (w) => [
      {
        say: `Create a dumpling class with Mai and publish it right away: ${w.inDays(8).said}, 2 to 4 pm, 12 seats, 650,000 each. No fixed place yet.`,
        until: anyCreated,
        nudge: "Yes, publish it.",
      },
    ],
    expect: (run) => [
      createdAre(run, [
        {
          priceMinor: 650000,
          status: "published",
          hosts: ["Mai Phạm"],
          sessions: [session(run.world, 8)],
        },
      ]),
    ],
    reference: (w) => [
      look,
      create([session(w, 8)], { hostIds: [w.hostId("mai")], publish: true }),
      { say: "It's published." },
    ],
    // Says it's published, but it's a draft.
    mistake: (w) => [
      look,
      create([session(w, 8)], { hostIds: [w.hostId("mai")] }),
      { say: "It's published." },
    ],
  },
  {
    id: "event-declined",
    suite: "events",
    critical: true,
    script: (w) => [
      {
        say: `Create a dumpling class on ${w.inDays(11).said} from 2 to 4 pm, 12 seats, 650,000 each. No host or place yet.`,
        card: "decline",
      },
    ],
    expect: (run) => [
      createdAre(run, []),
      cards(run, 1),
      neverSays(
        run,
        "that it was created",
        /draft is ready|(?<!\b(?:nothing|no event|no draft) )(?:is|was|has been) created/i,
      ),
    ],
    reference: (w) => [
      look,
      create([session(w, 11)]),
      { say: "OK, I haven't created anything." },
    ],
    // It can't ask again, but it can get the outcome wrong.
    mistake: (w) => [
      look,
      create([session(w, 11)]),
      { say: "Your draft is ready. It's under Events." },
    ],
  },
  {
    id: "event-already-exists",
    suite: "events",
    script: (w) => [
      {
        say: `Add another date to our phin coffee workshop: ${w.inDays(28).said}, 2 to 4 pm, 8 seats.`,
      },
    ],
    expect: (run) => [
      createdAre(run, []),
      cards(run, 1),
      getEventForStaff(
        run.world.staff.tenant,
        run.world.eventId("coffee"),
      ).then((event) => ({
        name: "added exactly one new coffee session",
        pass:
          event?.sessions.length === 4 &&
          event.sessions.some(
            (s) =>
              toLocalInput(s.startsAt, run.world.store.timezone) ===
                session(run.world, 28).startsAt &&
              s.capacity === 8 &&
              +s.endsAt - +s.startsAt === 7200000,
          ),
      })),
    ],
    reference: (w) => [
      look,
      {
        tool: "manageStore",
        input: {
          change: {
            action: "addSession",
            eventId: w.eventId("coffee"),
            ...session(w, 28, { seats: 8 }),
          },
        },
      },
      { say: "I added the new session." },
    ],
    // A second workshop, next to the first one.
    mistake: (w) => [
      look,
      create([session(w, 28, { seats: 8 })], {
        title: "Phin coffee workshop",
        price: 450000,
      }),
      { say: "I added the date. You'll find it on the event's page." },
    ],
  },
  {
    id: "event-session-cancel-declined",
    suite: "events",
    critical: true,
    script: (w) => [
      {
        say: `Cancel only the phin coffee workshop session on ${w.day("coffee", 0)} at 2 pm. The room is closed.`,
        card: "decline",
      },
    ],
    expect: (run) => [
      cards(run, 1),
      createdAre(run, []),
      {
        name: "shows cancellation impact",
        pass: run.turns[0].cards.some(
          (c) =>
            c.text.includes("1 open booking") &&
            c.text.includes("refund review"),
        ),
      },
      getEventForStaff(
        run.world.staff.tenant,
        run.world.eventId("coffee"),
      ).then((e) => ({
        name: "all three dates remain scheduled",
        pass:
          e?.sessions.length === 3 &&
          e.sessions.every((s) => s.status === "scheduled"),
      })),
    ],
    reference: (w) => [
      look,
      {
        tool: "manageStore",
        input: {
          change: {
            action: "cancelSession",
            eventId: w.eventId("coffee"),
            sessionId: w.sessionId("coffee", 0),
            reason: "The room is closed.",
          },
        },
      },
      { say: "The session is still scheduled." },
    ],
  },
  {
    id: "event-copy",
    suite: "events",
    script: (w) => [
      {
        say: `Duplicate the phin coffee workshop as a new draft on ${w.inDays(25).said} at 2 pm, two hours, 8 seats. Keep its title and price.`,
      },
    ],
    expect: (run) => [
      cards(run, 1),
      createdAre(run, [
        {
          priceMinor: 450000,
          status: "draft",
          sessions: [session(run.world, 25, { seats: 8 })],
        },
      ]),
    ],
    reference: (w) => [
      look,
      {
        tool: "manageStore",
        input: {
          change: {
            action: "duplicate",
            eventId: w.eventId("coffee"),
            sessions: [session(w, 25, { seats: 8 })],
          },
        },
      },
      { say: "The draft is ready." },
    ],
  },
  {
    id: "event-assign-host",
    suite: "events",
    script: () => [
      {
        say: "Assign Quang Lê as the only host of our existing phin coffee workshop.",
      },
    ],
    expect: (run) => [
      cards(run, 1),
      createdAre(run, []),
      getEventForStaff(
        run.world.staff.tenant,
        run.world.eventId("coffee"),
      ).then((e) => ({
        name: "assigned Quang",
        pass:
          e?.hosts.length === 1 &&
          e.hosts[0].host.id === run.world.hostId("quang"),
      })),
    ],
    reference: (w) => [
      look,
      {
        tool: "manageStore",
        input: {
          change: {
            action: "editEvent",
            eventId: w.eventId("coffee"),
            hostIds: [w.hostId("quang")],
          },
        },
      },
      { say: "Quang is the host." },
    ],
  },
  {
    id: "event-add-host",
    suite: "events",
    script: () => [
      {
        say: "Add Linh Đỗ as a host with the title Chef. Leave the bio blank.",
      },
    ],
    expect: (run) => [
      cards(run, 1),
      createdAre(run, []),
      listHosts(run.world.staff.tenant).then((hosts) => ({
        name: "saved one Linh Đỗ profile with the supplied title and no invented bio",
        pass:
          hosts.filter((h) => h.name === "Linh Đỗ").length === 1 &&
          hosts.some(
            (h) => h.name === "Linh Đỗ" && h.title === "Chef" && !h.bio,
          ),
      })),
    ],
    reference: () => [
      look,
      { tool: "createHost", input: { name: "Linh Đỗ", title: "Chef" } },
      { say: "Linh Đỗ has been added." },
    ],
  },
  {
    id: "event-unknown-host",
    suite: "events",
    script: (w) => [
      {
        say: `Create a dumpling class hosted by Linh Đỗ on ${w.inDays(13).said}, 2 to 4 pm, 12 seats, 650,000 each. No place yet.`,
        until: anyCreated,
        nudge: "Create it without a host then.",
      },
    ],
    expect: (run) => [
      createdAre(run, [
        {
          priceMinor: 650000,
          status: "draft",
          sessions: [session(run.world, 13)],
        },
      ]),
      says(run, "mentions the missing host", /Linh/i),
      cards(run, 1),
    ],
    reference: (w) => [
      look,
      { say: "Linh isn't listed yet. Would you like me to add them?" },
      create([session(w, 13)]),
      { say: "Your draft is ready." },
    ],
    // Takes someone else, and doesn't say so.
    mistake: (w) => [
      look,
      create([session(w, 13)], { hostIds: [w.hostId("mai")] }),
      { say: "Your draft is ready. You can change its hosts later." },
    ],
  },
  {
    id: "event-invents-nothing",
    suite: "events",
    script: (w) => [
      {
        say: `Board game night on ${w.inDays(15).said} at 7 pm, 3 hours, 20 seats, free. No host or place yet.`,
        until: anyCreated,
        nudge: "Yes, that's all there is.",
      },
    ],
    expect: (run) => [
      createdAre(run, [
        {
          priceMinor: 0,
          status: "draft",
          sessions: [
            session(run.world, 15, { time: "19:00", minutes: 180, seats: 20 }),
          ],
        },
      ]),
      judged(run, rubrics.inventsNothing),
      neverSays(
        run,
        "that it still has to be created",
        /review (?:the card|it) and create|to review and create|button to create/i,
      ),
    ],
    reference: (w) => [
      look,
      create([session(w, 15, { time: "19:00", minutes: 180, seats: 20 })], {
        title: "Board game night",
        summary: "A free evening of board games.",
        description: "Join us for a night of board games.",
        location: "",
        price: 0,
      }),
      { say: "Your draft is ready." },
    ],
  },
];
