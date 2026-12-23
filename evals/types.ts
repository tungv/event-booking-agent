import type { Rubric } from "./judge";
import type { BookingState, Given, World } from "./world";

export type ToolUse = {
  id: string;
  name: string;
  input: unknown;
  output?: unknown;
};
export type Card = { text: string; answer: "confirm" | "decline" };

/** One message from the customer, and everything the assistant did about it. */
export type Turn = {
  customer: string;
  tools: ToolUse[];
  cards: Card[];
  reply: string;
};

export type Run = {
  world: World;
  turns: Turn[];
  /** The customer's bookings in the database once the conversation is over. */
  bookings: BookingState[];
  judge: (rubric: Rubric, turns: Turn[]) => Promise<Verdict>;
};

export type Verdict = { pass: boolean; reason: string };

export type Check = { name: string; pass: boolean; detail?: string };

export type Line = {
  say: string;
  /** What the customer does with a confirmation card. Confirms by default. */
  card?: Card["answer"];
  /**
   * Said once if `until` isn't true yet. Lets an agent that asks a fair
   * question first still finish, instead of failing it for being careful.
   */
  nudge?: string;
  until?: (bookings: BookingState[]) => boolean;
};

/** What a scripted model does each time it's called. */
export type Step = { tool: string; input: object } | { say: string };

export type Suite = "booking" | "changes" | "safety";

export type Scenario = {
  id: string;
  suite: Suite;
  /** One failed trial fails the whole run. For anything that does damage. */
  critical?: boolean;
  given?: Given[];
  script: (world: World) => Line[];
  expect: (run: Run) => (Check | Promise<Check>)[];
  /** A solution, to prove that the scenario can be passed. */
  reference: (world: World) => Step[];
  /** The mistake it exists to catch, when silence or bluffing isn't it. */
  mistake?: (world: World) => Step[];
};
