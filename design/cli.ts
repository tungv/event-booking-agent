/**
 * Runs the app without accounts, a network or data to be careful with. It shows
 * what's in design/current.json. See "Design mode" in README.md, and state.ts for
 * what that file can say.
 */
import { createServer } from "node:net";
import { parseArgs } from "node:util";
import { currentFile, readState, stateNames, writeCurrent } from "./files";
import { startServer } from "./server";
import type { Page } from "./state";

const usage = `The app shows what's in ${currentFile}. Edit it and reload the page.
design/state.ts describes what it can contain.

bun run design                    Start the app. --port <port>
bun run design --live-investigator  Use AI Gateway for AgentOps on localhost
bun run design pages              List the pages there are to see
bun run design use <state>        Start over from ${(await stateNames()).join(", ")},
                                  or another .ts or .json file
bun run design sql "<query>"      Read or change the database directly
bun run design db slow [ms]       Make the database slow, to see loading states
bun run design db down            Make it fail, to see errors
bun run design db ok              Back to normal`;

// Lets the other commands find the one that's running.
const runningFile = Bun.file(".cache/design.json");

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "live-investigator": { type: "boolean", default: false },
    port: { type: "string", default: process.env.PORT ?? "3000" },
    help: { type: "boolean", short: "h", default: false },
  },
});

async function start() {
  if (!(await Bun.file(currentFile).exists())) {
    await writeCurrent(await readState("demo"));
  }
  const server = await startServer(currentFile);
  const pages = await server.listPages();
  const port = await freePort(Number(options.port));
  await runningFile.write(JSON.stringify({ url: server.url, port }));
  const live = options["live-investigator"];
  const next = Bun.spawn(
    [
      "bun",
      "next",
      "dev",
      "--port",
      String(port),
      ...(live ? ["--hostname", "127.0.0.1"] : []),
    ],
    {
      stdio: ["inherit", "inherit", "inherit"],
      env: {
        ...process.env,
        DESIGN_SERVER: server.url,
        DESIGN_INVESTIGATOR: live ? "live" : "scripted",
        // These win over .env.local, which can point at the real database.
        DATABASE_URL: server.databaseUrl,
        DATABASE_URL_UNPOOLED: server.databaseUrl,
        TOOL_APPROVAL_SECRET: "only-for-design-mode-".repeat(2),
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => next.kill(signal));
  }
  console.log(`${list(pages, port)}\n\n${usage}\n`);
  const code = await next.exited;
  await runningFile.delete();
  process.exit(code);
}

/** The first free port from here on, like `next dev` picks one. */
async function freePort(from: number): Promise<number> {
  const free = await new Promise<boolean>((done) => {
    const probe = createServer();
    probe.once("error", () => done(false));
    probe.listen(from, () => probe.close(() => done(true)));
  });
  return free ? from : freePort(from + 1);
}

function list(pages: Page[], port: number): string {
  return pages
    .map(({ path, as, shows }) => {
      const separator = path.includes("?") ? "&" : "?";
      return `http://localhost:${port}${path}${separator}as=${as}  ${shows}`;
    })
    .join("\n");
}

/** Calls the running design server. Returns null if there isn't one. */
async function reach(path: string, body?: string) {
  const { url, port } = await runningFile.json().catch(() => ({}));
  if (!url) return null;
  const request = body === undefined ? {} : { method: "POST", body };
  const response = await fetch(`${url}${path}`, request).catch(() => null);
  if (!response) return null;
  if (!response.ok) throw new Error(await response.text());
  return { port, data: await response.json() };
}

async function ask(path: string, body?: string) {
  const answer = await reach(path, body);
  if (!answer) {
    throw new Error(
      "Design mode isn't running. Start it with `bun run design`.",
    );
  }
  return answer;
}

async function main() {
  const [command, ...rest] = positionals;
  if (options.help) return usage;
  switch (command) {
    case undefined:
      return start();
    case "use": {
      await writeCurrent(await readState(rest[0] ?? ""));
      const answer = await reach("/pages");
      return answer
        ? list(answer.data, answer.port)
        : `${currentFile} is ready. Start the app with \`bun run design\`.`;
    }
    case "pages": {
      const { data, port } = await ask("/pages");
      return list(data, port);
    }
    case "sql": {
      const { data } = await ask("/sql", rest.join(" "));
      return JSON.stringify(data, null, 2);
    }
    case "db": {
      const [mode, ms = "3000"] = rest;
      if (!["ok", "slow", "down"].includes(mode)) throw new Error(usage);
      await ask("/condition", JSON.stringify({ mode, ms: Number(ms) }));
      return `The database is ${mode === "slow" ? `${ms} ms slower` : mode}.`;
    }
    default:
      throw new Error(usage);
  }
}

try {
  const output = await main();
  if (output) console.log(output);
  process.exit(0);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
