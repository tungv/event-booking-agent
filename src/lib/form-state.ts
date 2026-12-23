export type ActionState = {
  /** Changes on every run, so the same message can be announced twice. */
  id: number;
  status: "idle" | "success" | "error";
  message: string;
  fieldErrors: Record<string, string>;
  /** What was submitted, to refill the form: React resets it after an action. */
  values: Record<string, string[]>;
};

export const idle: ActionState = {
  id: 0,
  status: "idle",
  message: "",
  fieldErrors: {},
  values: {},
};
