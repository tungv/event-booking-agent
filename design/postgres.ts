/**
 * A real Postgres with the real migrations, in memory. It listens on a local
 * port, because `next dev` runs several processes that have to share it.
 *
 * It never takes a connection string, so it can't reach a database that matters.
 */
import { createServer, type Socket } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

export async function openDatabase() {
  const db = await PGlite.create({ extensions: { pg_trgm, unaccent } });
  await migrate(drizzle(db), { migrationsFolder: "./drizzle" });
  return db;
}

// What a client can send before its startup message.
const encryptionRequests = [80877103, 80877104];
const cancelRequest = 80877102;
const terminate = "X".charCodeAt(0);

/** The first complete message, or null if the rest is still on its way. */
function firstMessage(data: Buffer, started: boolean): Buffer | null {
  // Every message but the first starts with a byte that says what it is.
  const type = started ? 1 : 0;
  if (data.length < type + 4) return null;
  const length = type + data.readInt32BE(type);
  return data.length < length ? null : data.subarray(0, length);
}

/** ReadyForQuery, with "I" for idle: no transaction is open. */
const isIdle = (reply: Buffer) =>
  reply.subarray(-6).equals(Buffer.from("Z\0\0\0\x05I"));

/**
 * PGlite has a single session, so clients take turns. A turn lasts until
 * Postgres is idle, which keeps a transaction, and the messages that make up one
 * query, together.
 */
export async function serveDatabase(seed?: (db: PGlite) => Promise<void>) {
  const db = await openDatabase();
  await seed?.(db);
  let lastTurn = Promise.resolve();

  async function takeTurn(): Promise<() => void> {
    const previous = lastTurn;
    const { promise, resolve } = Promise.withResolvers<void>();
    lastTurn = promise;
    await previous;
    return resolve;
  }

  async function talk(socket: Socket, beforeTurn: () => Promise<void>) {
    let received = Buffer.alloc(0);
    let started = false;
    let endTurn: (() => void) | null = null;
    try {
      for await (const chunk of socket) {
        received = Buffer.concat([received, chunk]);
        for (
          let message = firstMessage(received, started);
          message;
          message = firstMessage(received, started)
        ) {
          received = received.subarray(message.length);
          if (started) {
            if (message[0] === terminate) return;
            if (!endTurn) await beforeTurn();
          } else {
            const code = message.readInt32BE(4);
            if (code === cancelRequest) return;
            if (encryptionRequests.includes(code)) {
              socket.write("N");
              continue;
            }
            started = true;
          }
          endTurn ??= await takeTurn();
          const replies: Buffer[] = [];
          await db.execProtocolRawStream(message, {
            onRawData: (data) => replies.push(Buffer.from(data)),
          });
          const reply = Buffer.concat(replies);
          if (isIdle(reply)) {
            endTurn();
            endTurn = null;
          }
          socket.write(reply);
        }
      }
    } catch {
      // The client is gone, or beforeTurn() wants it to think the server is.
    } finally {
      if (endTurn) {
        await db.exec("rollback").catch(() => {});
        endTurn();
      }
      socket.destroy();
    }
  }

  return {
    /** Returns a host and port. `beforeTurn` can delay a client, or refuse it. */
    async listen(beforeTurn = async () => {}): Promise<string> {
      const server = createServer((socket) => talk(socket, beforeTurn));
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      const { port } = server.address() as { port: number };
      return `127.0.0.1:${port}`;
    },
  };
}
