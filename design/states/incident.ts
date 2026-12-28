import type { State } from "../state";
import demo from "./demo";

export default { ...demo, sampleTraces: "incident" } satisfies State;
