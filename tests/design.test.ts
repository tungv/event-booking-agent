/** Design mode has to reach states that the app itself would refuse to create. */
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
} from "next/constants";
import { Pool } from "pg";
import { readState, stateNames } from "../design/files";
import { openDatabase } from "../design/postgres";
import { startServer } from "../design/server";
import { openShop } from "../design/shop";
import { apply, expand, type State } from "../design/state";
import nextConfig from "../next.config";

const names = await stateNames();

let db: PGlite;
beforeAll(async () => {
  db = await openDatabase();
});

const use = async (state: State) => {
  const expanded = expand(state);
  await apply(drizzle(db), expanded);
  return expanded;
};
const query = async (sql: string) => (await db.query(sql)).rows;

// One after the other, because they share a database.
describe.serial("states", () => {
  for (const name of names) {
    test(`"${name}" can be stored`, async () => {
      const { rows } = await use(await readState(name));
      const [stored] = await query(
        `select (select count(*)::int from stores) as stores,
                (select count(*)::int from events) as events,
                (select count(*)::int from bookings) as bookings,
                (select count(*)::int from payments) as payments`,
      );
      expect(stored).toEqual({
        stores: rows.stores.length,
        events: rows.events.length,
        bookings: rows.bookings.length,
        payments: rows.payments.length,
      });
    });
  }

  test("the booking incident is isolated to one release and store", async () => {
    const incident = await openDatabase();
    try {
      await apply(drizzle(incident), expand(await readState("incident")));
      const query = async (sql: string) => (await incident.query(sql)).rows;
      const periods =
        await query(`select s.slug, r.started_at >= now()-interval '7 days' as recent,
      count(distinct r.conversation_id)::int as conversations,
      count(distinct r.conversation_id) filter(where t.status='failed')::int as faults,
      count(*) filter(where t.status='refused')::int as refusals
      from agent_runs r join stores s on s.id=r.store_id join agent_steps t on t.run_id=r.id
      group by 1,2 order by 1,2`);
      expect(periods).toEqual(
        ["harbour-clay-studio", "saigon-supper-club"].flatMap((slug) =>
          [false, true].map((recent) => ({
            slug,
            recent,
            conversations: 70,
            faults: recent && slug === "saigon-supper-club" ? 13 : 1,
            refusals: 7,
          })),
        ),
      );
      expect(
        await query(`select r.release, r.status, t.duration_ms, count(*)::int as calls
      from agent_runs r join agent_steps t on t.run_id=r.id
      where t.tool='bookSeats' and t.status='failed'
      group by 1,2,3 order by calls`),
      ).toEqual([
        { release: "b72d4ef", status: "answered", duration_ms: 5000, calls: 4 },
        { release: "b72d4ef", status: "failed", duration_ms: 5000, calls: 8 },
      ]);
      expect(
        await query(`select count(*)::int as abandoned from agent_runs r
      where r.status='waiting' and not exists (select 1 from agent_runs later
      where later.conversation_id=r.conversation_id and later.started_at>r.started_at)`),
      ).toEqual([{ abandoned: 28 }]);
    } finally {
      await incident.close();
    }
  });

  test('"shopify" has a payment in every state, which the shop agrees with', async () => {
    const { shops } = await use(await readState("shopify"));
    const states = await query(
      `select distinct case when p.status = 'open' and p.expires_at <= now()
                then 'lapsed' else p.status::text end as checkout,
              b.payment_status
       from payments p join bookings b on b.payment_id = p.id`,
    );
    expect(
      states.map((row) => Object.values(row as object).join(" ")).sort(),
    ).toEqual(
      expect.arrayContaining([
        "expired unpaid",
        "lapsed unpaid",
        "open unpaid",
        "paid paid",
        "paid refund_requested",
        "refunded refunded",
      ]),
    );

    // A draft order that doesn't match its bookings would be replaced at once.
    const stored = (await query(
      `select p.store_id, p.shopify_draft_order_id as draft, p.shopify_variant_id as variant,
              p.shopify_order_id as order_id, p.amount_minor,
              b.reference, b.seats, b.total_minor, b.refunded_minor
       from payments p join bookings b on b.payment_id = p.id
       where p.status <> 'expired'
         and (p.status <> 'open' or b.status in ('pending', 'confirmed'))`,
    )) as Record<string, string | number | null>[];
    expect(stored.length).toBeGreaterThan(0);
    for (const row of stored) {
      const shop = openShop(shops[row.store_id as string], (id) => id);
      const state = await shop.getOrderState(row.draft as string);
      expect(state?.orderId).toBe(row.order_id as string | null);
      expect(
        state?.lines.find((line) => line.bookingReference === row.reference),
      ).toMatchObject({
        variantId: row.variant,
        quantity: row.seats,
        paidMinor: row.total_minor,
        refundedMinor: row.refunded_minor,
      });
    }
  });

  test("any booking status goes with any payment, at any time", async () => {
    await use(await readState("everything"));
    const [{ combinations }] = (await query(
      `select count(distinct (b.status, b.payment_status, s.status,
                s.starts_at > now(), s.ends_at > now()))::int as combinations
       from bookings b join event_sessions s on s.id = b.session_id
       join events e on e.id = s.event_id where e.slug = 'every-kind-of-booking'`,
    )) as { combinations: number }[];
    expect(combinations).toBe(4 * 6 * 4);
  });

  test("the rules still apply to the app afterwards", async () => {
    await use({
      stores: [{ events: [{ sessions: [{ starts: "-2h" }] }] }],
    });
    const book = db.transaction(async (tx) => {
      await tx.query(
        `select set_config('role', 'app_user', true),
                set_config('app.user_id', 'customer', true),
                set_config('app.store_id', (select id::text from stores), true)`,
      );
      await tx.query(
        `insert into bookings (store_id, session_id, account_id, seats)
         select store_id, id, app.current_account_id(), 1 from event_sessions`,
      );
    });
    await expect(book).rejects.toThrow("SESSION_STARTED");
  });
});

describe("descriptions", () => {
  test("URLs stay the same when the state changes", () => {
    const at = (left: number) =>
      expand({
        stores: [{ events: [{ sessions: [{ left, bookings: [{}] }] }] }],
      }).pages.map(({ path }) => path);
    expect(at(0)).toEqual(at(3));
  });

  test("what's left out is filled in, and [] means none", () => {
    expect(expand({}).rows.sessions).toHaveLength(1);
    expect(expand({ stores: [{ events: [] }] }).rows.events).toEqual([]);
    expect(expand({ stores: [] }).rows.stores).toEqual([]);
  });

  test("someone who books gets an account", () => {
    const { rows } = expand({
      stores: [
        {
          people: {},
          events: [{ sessions: [{ bookings: [{ by: "ana-lu" }] }] }],
        },
      ],
    });
    expect(rows.accounts).toMatchObject([{ role: "customer", name: "Ana Lu" }]);
  });

  test.each([
    [{ stores: [{ events: [{ shopify: {} }] }] }, 'has no "shopify"'],
    [
      { stores: [{ shopify: "saved", events: [{ shopify: {} }] }] },
      "connected or disconnected",
    ],
    [{ stores: [{ events: [{ sesions: [] }] }] }, "sesions"],
    [
      { stores: [{ events: [{ sessions: [{ starts: "soon" }] }] }] },
      "isn't a time",
    ],
    [
      {
        stores: [{ events: [{ sessions: [{ capacity: 1, bookings: [{}] }] }] }],
      },
      "doesn't fit",
    ],
  ])("mistakes are explained: %j", (state, message) => {
    expect(() => expand(state as State)).toThrow(message);
  });
});

test("the app shows what's in the file, from the moment it's saved", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "design-")), "current.json");
  const save = (content: string) => Bun.write(file, content);
  await save('{"stores":[]}');
  const { url, databaseUrl } = await startServer(file);
  const pool = new Pool({ connectionString: databaseUrl });
  // What every request does first, and then what a page does.
  const version = async () => (await fetch(`${url}/version`)).text();
  const names = async () => {
    await version();
    const { rows } = await pool.query("select name from stores");
    return rows.map(({ name }) => name);
  };
  expect(await names()).toEqual([]);
  const before = await version();

  await save('{"stores":[{"name":"First"}]}');
  expect(await names()).toEqual(["First"]);
  expect(await version()).not.toBe(before);

  // What someone does in the app stays, until the file is saved again.
  await pool.query("update stores set name = 'Renamed'");
  expect(await names()).toEqual(["Renamed"]);
  await save('{"stores":[{"name":"First"}]}');
  expect(await names()).toEqual(["First"]);

  await save('{"stores":[{"nam":"Second"}]}');
  expect(await version()).toContain('Unrecognized key: "nam"');
  await save('{"stores":[{"name":"Second"}]}');
  expect(await names()).toEqual(["Second"]);
  await pool.end();
});

test("only the dev server can use the stand-ins", () => {
  process.env.DESIGN_SERVER = "http://127.0.0.1:1";
  const aliases = (phase: string) => nextConfig(phase).turbopack?.resolveAlias;
  expect(aliases(PHASE_PRODUCTION_BUILD)).toBeUndefined();
  expect(aliases(PHASE_DEVELOPMENT_SERVER)).toHaveProperty("@clerk/nextjs");
  expect(aliases(PHASE_DEVELOPMENT_SERVER)?.["@/agent/model"]).toBe(
    "./design/stand-ins/model.ts",
  );
  process.env.DESIGN_INVESTIGATOR = "live";
  expect(aliases(PHASE_DEVELOPMENT_SERVER)?.["@/agent/model"]).toBe(
    "./design/stand-ins/live-investigator.ts",
  );
  expect(aliases(PHASE_PRODUCTION_BUILD)).toBeUndefined();
  delete process.env.DESIGN_INVESTIGATOR;
  delete process.env.DESIGN_SERVER;
});
