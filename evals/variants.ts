import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import type { LanguageModel } from "ai";
import { $ } from "bun";
import { asChange } from "@/agent/change";
import { createEventAgent } from "@/agent/event-agent";
import { defaultModel } from "@/agent/model";
import { createSupportAgent } from "@/agent/support-agent";
import { setShopifyFactory } from "@/shopify/client";
import { fakeShopify } from "@/shopify/fake";
import { scriptedModel } from "./scripted";
import type { Scenario, Suite } from "./types";
import type { World } from "./world";

type Assistants = {
  createSupportAgent: typeof createSupportAgent;
  /** Commits from before the event assistant don't have it. */
  createEventAgent?: typeof createEventAgent;
  /** Before this, the assistant got what they typed as it was. */
  asChange?: typeof asChange;
  /** Commits from before Shopify can't book an event that's sold there. */
  setShopifyFactory?: typeof setShopifyFactory;
};

/** One version of the assistants. */
export type Version = {
  /** Which scenarios it can run. */
  has: (scenario: Pick<Scenario, "suite" | "inShopify">) => boolean;
  /** Builds the assistant that a suite is about, for one request. */
  createAgent: (
    suite: Suite,
    world: Pick<World, "store" | "staff" | "customer">,
    chatId: string,
    sent: Date[],
    model: LanguageModel,
  ) =>
    | ReturnType<typeof createSupportAgent>
    | ReturnType<typeof createEventAgent>;
  /** What its chat sends when they type a change instead of confirming. */
  asChange: (text: string) => string;
};

/** What an eval runs: the assistants' code, and the model they run on. */
export type Variant = Version & { name: string; model: string };

const version = (assistants: Assistants): Version => ({
  has: ({ suite, inShopify }) =>
    (suite !== "events" || assistants.createEventAgent !== undefined) &&
    (!inShopify || assistants.setShopifyFactory !== undefined),
  createAgent(suite, { store, staff, customer }, chatId, sent, model) {
    if (suite !== "events") {
      const context = { ...customer, store, chatId, sent };
      return assistants.createSupportAgent(context, model);
    }
    if (!assistants.createEventAgent) throw new Error("No event assistant.");
    const context = { ...staff, store, chatId, sent };
    return assistants.createEventAgent(context, model);
  },
  asChange: assistants.asChange ?? ((text) => text),
});

/** The assistants in the working tree. */
export const workingTree = {
  ...version({
    createSupportAgent,
    createEventAgent,
    asChange,
    setShopifyFactory,
  }),
  defaultModel,
};

/**
 * The assistants as they were at a commit, with the instructions, tools and
 * data layer they had then. They run next to the ones in the working tree, in
 * the same process and against the same database.
 */
export async function agentAt(ref: string) {
  const found = await $`git rev-parse --short --verify ${`${ref}^{commit}`}`
    .quiet()
    .nothrow();
  if (found.exitCode !== 0) throw new Error(`Git has no commit "${ref}".`);
  const commit = found.text().trim();

  // Inside the repository, so that it finds node_modules. It has a
  // tsconfig.json of its own, so "@/" means the old src and not the current one.
  await mkdir("evals/.agents", { recursive: true });
  const folder = await mkdtemp(resolve("evals/.agents", `${commit}-`));
  try {
    await $`git archive ${commit} src tsconfig.json | tar -x -C ${folder}`.quiet();
    const read = async (name: string, from = "agent") => {
      const file = `${folder}/src/${from}/${name}.ts`;
      return existsSync(file) ? await import(file) : undefined;
    };
    const support = await read("support-agent");
    const events = await read("event-agent");
    const change = await read("change");
    // It has its own copy of this, which would go to the real Shopify.
    const shopify = await read("client", "shopify");
    shopify?.setShopifyFactory(({ storeId }: { storeId: string }) =>
      fakeShopify(storeId),
    );
    // Before that file existed, the agent's own file said which model it is.
    const model = (await read("model")) ?? support;
    if (!support) throw new Error(`There's no assistant at ${commit}.`);

    const old = version({
      ...support,
      ...events,
      ...change,
      ...shopify,
    });
    for (const suite of ["booking", "events"] as const) {
      if (old.has({ suite }) && !(await takesModel(old, suite))) {
        throw new Error(
          `The assistants at ${commit} can't be compared: they don't run on the model the evals give them.`,
        );
      }
    }
    return {
      ...old,
      name: ref.startsWith(commit) ? commit : `${ref}@${commit}`,
      commit,
      defaultModel: model.defaultModel as string | undefined,
    };
  } finally {
    // It's in memory now.
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Whether `src` is the same in two commits, or in one and the working tree.
 * Comparing them then only measures how much the results vary.
 */
export async function sameCode(a: string, b?: string): Promise<boolean> {
  const commits = b === undefined ? [a] : [a, b];
  const { exitCode, stderr } = await $`git diff --quiet ${commits} -- src`
    .quiet()
    .nothrow();
  // 1 is a difference. Anything above is Git failing, which says nothing.
  if (exitCode > 1) throw new Error(stderr.toString().trim());
  return exitCode === 0;
}

/**
 * Old code can expect other arguments. Without this, it would run on its own
 * default model and the results would look fine.
 */
export async function takesModel(old: Version, suite: Suite): Promise<boolean> {
  const model = scriptedModel([{ say: "Hello!" }]);
  // An assistant looks up whether its store is connected to Shopify.
  const id = crypto.randomUUID();
  const store = {
    id,
    slug: "",
    name: "",
    tagline: "",
    timezone: "UTC",
    currency: "USD",
  };
  const tenant = { storeId: id, userId: "" };
  const customer = { tenant, accountId: "", customerName: "" };
  const staff = { tenant, staffName: "" };
  try {
    const world = { store, customer, staff };
    const agent = old.createAgent(suite, world, "", [new Date()], model);
    await agent.generate({ messages: [{ role: "user", content: "Hi" }] });
  } catch {
    return false;
  }
  return model.doGenerateCalls.length > 0;
}
