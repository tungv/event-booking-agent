/** What design mode uses instead of Neon and Vercel Blob. */
import { stat } from "node:fs/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import sharp from "sharp";
import { type Poster, posters, renderPoster } from "../scripts/posters";
import { serveDatabase } from "./postgres";
import { checkoutAddress, type ShopState } from "./shop";
import { apply, expand, type Page, profileOf } from "./state";

/** "slow" shows loading states, and "down" shows errors. */
export type Condition = { mode: "ok" | "slow" | "down"; ms: number };

/** `file` has the state to show. Saving it replaces all data. */
export async function startServer(file: string) {
  const postgres = await serveDatabase();
  let condition: Condition = { mode: "ok", ms: 0 };
  // The app has an address of its own, so that only the app notices.
  const appAddress = await postgres.listen(async () => {
    if (condition.mode === "down") throw new Error("It's down");
    if (condition.mode === "slow") await Bun.sleep(condition.ms);
  });
  const pool = new Pool({
    connectionString: `postgres://postgres@${await postgres.listen()}/postgres`,
    max: 1,
  });
  const db = drizzle(pool);

  let pages: Page[] = [];
  let shops: Record<string, ShopState> = {};
  // The app's cache starts over when this changes. See cache-handler.mjs.
  let version = 0;
  const uploads = new Map<string, Blob>();
  const imageUrl = (name: string): string =>
    `${http.url.origin}/images/${name}`;

  let savedAt = 0;
  let mistake: Error | null = null;
  let lastRefresh = Promise.resolve();

  /**
   * Applies the file if it was saved since the last time. The app asks for
   * /version at the start of every request, so a page never shows what was there
   * before. Watching the file wouldn't do: shared folders of VMs and containers
   * often don't pass those events on.
   */
  function refresh(): Promise<void> {
    lastRefresh = lastRefresh.catch(() => {}).then(readFile);
    return lastRefresh;
  }

  async function readFile() {
    const { mtimeMs } = await stat(file).catch(() => {
      throw new Error(
        `${file} is gone. \`bun run design use demo\` creates it.`,
      );
    });
    if (mtimeMs !== savedAt) {
      savedAt = mtimeMs;
      mistake = null;
      try {
        const expanded = expand(await Bun.file(file).json(), {
          imageUrl,
          invoiceUrl: checkoutAddress(http.url.origin),
        });
        await apply(db, expanded);
        pages = expanded.pages;
        shops = expanded.shops;
        version++;
      } catch (error) {
        mistake = new Error(`${file} has a mistake. ${reason(error)}`);
      }
    }
    // Showing the old data instead would look like the change did nothing.
    if (mistake) throw mistake;
  }

  async function run(query: string) {
    await refresh();
    const client = await pool.connect();
    try {
      // Without the triggers and foreign keys, like apply() in state.ts.
      await client.query("begin; set local session_replication_role = replica");
      const results = [await client.query(query)].flat();
      await client.query("commit");
      return results.map(({ command, rowCount, rows }) => ({
        command,
        rowCount,
        rows,
      }));
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
      version++;
    }
  }

  const http = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      "/version": async () => {
        await refresh();
        return new Response(String(version));
      },
      "/pages": async () => Response.json(await listPages()),
      "/sql": {
        POST: async (request) => Response.json(await run(await request.text())),
      },
      "/condition": {
        POST: async (request) => {
          condition = await request.json();
          return Response.json(condition);
        },
      },
      // What the app makes a store's fake Shopify from. See stand-ins/shopify.ts.
      "/shop/:storeId": async ({ params }) => {
        await refresh();
        // A shop that was connected in the app has nothing in it.
        const shop = shops[params.storeId] ?? {
          currency: "AUD",
          variants: [],
          drafts: [],
        };
        return Response.json({ loaded: savedAt, ...shop });
      },
      "/checkout/:id": () =>
        new Response(
          "This stands in for Shopify's checkout, so nothing can be paid here. To see a booking once it's paid, set its checkout to \"paid\" in design/current.json.",
        ),
      "/approval": () =>
        new Response(
          'This stands in for Shopify, so no app can be approved here. To see a connected shop, set the store\'s "shopify" to "connected" in design/current.json.',
        ),
      "/people": async () => Response.json(await listPeople()),
      "/people/:id": async ({ params }) => {
        const people = await listPeople();
        return Response.json(
          people.find((person) => person.id === params.id) ?? {
            id: params.id,
            ...profileOf(params.id),
            stores: [],
          },
        );
      },
      "/images": {
        POST: async (request) => {
          const name = `upload-${crypto.randomUUID()}`;
          uploads.set(name, await request.blob());
          return Response.json({ url: imageUrl(name) });
        },
      },
      "/images/:name": async ({ params: { name } }) => {
        const upload = uploads.get(name);
        if (upload) return new Response(upload);
        const image = await draw(name);
        return image
          ? new Response(new Uint8Array(image), {
              headers: { "Content-Type": "image/webp" },
            })
          : new Response("There's no such image.", { status: 404 });
      },
    },
    error: (error) => new Response(error.message, { status: 400 }),
  });

  async function listPages() {
    await refresh();
    return pages;
  }

  async function listPeople() {
    const { rows } = await pool.query<{
      id: string;
      name: string;
      email: string;
      stores: string[];
    }>(
      `select user_id as id, max(a.name) as name, max(a.email) as email,
              array_agg(a.role || ' of ' || s.name order by a.role, s.name) as stores
       from store_accounts a join stores s on s.id = a.store_id
       group by user_id order by min(a.role), user_id`,
    );
    return rows;
  }

  return {
    url: http.url.origin,
    databaseUrl: `postgres://postgres@${appAddress}/postgres`,
    listPages,
  };
}

export type Person = {
  id: string;
  name: string;
  email: string;
  stores: string[];
};

/** Drizzle's own message is the whole query. Why it failed is in the cause. */
function reason(error: unknown): string {
  const { message, cause } = error as Error;
  return cause instanceof Error ? cause.message : message;
}

/** A poster, or a plain image in the size that its name says. */
async function draw(name: string): Promise<Buffer | null> {
  if (posters.includes(name as Poster)) return renderPoster(name as Poster);
  const [, width, height] = name.match(/^(\d{1,4})x(\d{1,4})$/) ?? [];
  if (!width) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#c9b79c"/>
    <path d="M0 0 ${width} ${height}M${width} 0 0 ${height}" stroke="#8a6a4f" stroke-width="4"/>
  </svg>`;
  return sharp(Buffer.from(svg)).webp().toBuffer();
}
