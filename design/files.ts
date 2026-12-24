/** Where the data of design mode is. state.ts says what can be in there. */
import { readdir } from "node:fs/promises";
import { join, parse, resolve } from "node:path";
import { expand, type State } from "./state";

/** What the app shows. Git ignores it, so every checkout has its own. */
export const currentFile = "design/current.json";

/** Every file in here is a state to start from, by its name. */
const folder = "design/states";

export async function stateNames(): Promise<string[]> {
  return (await readdir(folder)).map((file) => parse(file).name).sort();
}

/** Takes the name of a state, or a path to a .ts or .json file. */
export async function readState(input: string): Promise<State> {
  const files = await readdir(folder);
  const named = files.find((file) => parse(file).name === input);
  const path = named ? join(folder, named) : input;
  if (!/\.(ts|json)$/.test(path) || !(await Bun.file(path).exists())) {
    throw new Error(
      `There's no state "${input}". Use ${(await stateNames()).join(", ")}, or a .ts or .json file. To describe one yourself, edit ${currentFile}.`,
    );
  }
  return (await import(resolve(path))).default;
}

/** Makes the app show a state. Refuses one with mistakes in it. */
export async function writeCurrent(state: State) {
  expand(state);
  await Bun.write(currentFile, `${JSON.stringify(state, null, 2)}\n`);
}
