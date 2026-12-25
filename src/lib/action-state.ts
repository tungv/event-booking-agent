import { unstable_rethrow } from "next/navigation";
import type { z } from "zod";
import { DomainError } from "@/db/errors";
import { type ActionState, idle } from "./form-state";

export type { ActionState };

export class InvalidForm extends Error {
  constructor(readonly fieldErrors: Record<string, string>) {
    super("Check the highlighted fields.");
  }
}

export function parseForm<T extends z.ZodType>(
  schema: T,
  formData: FormData,
): z.output<T> {
  const result = schema.safeParse(Object.fromEntries(formData));
  if (result.success) return result.data;
  const fieldErrors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
  }
  throw new InvalidForm(fieldErrors);
}

/**
 * Runs a server action's body and turns expected failures into form state. That goes
 * back to the browser with what was submitted, except for the fields in `secret`.
 */
export async function runAction(
  previous: ActionState,
  formData: FormData,
  body: () => Promise<string>,
  { secret = [] }: { secret?: string[] } = {},
): Promise<ActionState> {
  const id = previous.id + 1;
  try {
    const message = await body();
    return { ...idle, id, status: "success", message };
  } catch (error) {
    unstable_rethrow(error); // redirect() and notFound()
    const values: ActionState["values"] = {};
    for (const [key, value] of formData) {
      if (
        typeof value === "string" &&
        !key.startsWith("$") &&
        !secret.includes(key)
      ) {
        values[key] = [...(values[key] ?? []), value];
      }
    }
    const failed = { id, status: "error" as const, values };
    if (error instanceof InvalidForm) {
      return {
        ...failed,
        message: error.message,
        fieldErrors: error.fieldErrors,
      };
    }
    if (error instanceof DomainError) {
      return { ...failed, message: error.message, fieldErrors: {} };
    }
    console.error(error);
    return {
      ...failed,
      message: "Something went wrong on our side. Try again.",
      fieldErrors: {},
    };
  }
}
