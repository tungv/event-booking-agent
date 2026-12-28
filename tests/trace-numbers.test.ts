import { expect, test } from "bun:test";
import { formatCount } from "@/lib/format";
import { duration, firstLine, formatQuantities } from "@/lib/trace-text";

test("AgentOps groups quantities while keeping identifiers and precision intact", () => {
  expect(formatCount(1234567)).toBe("1,234,567");
  expect(firstLine("Timeout (5000 ms)\nstack")).toBe("Timeout (5,000 ms)");
  expect(
    formatQuantities(
      "12000 calls, 1200.50 ms, 5,000 ms, 2026-12-28, #1234, b72d4ef",
    ),
  ).toBe("12,000 calls, 1,200.50 ms, 5,000 ms, 2026-12-28, #1234, b72d4ef");
  expect(duration(59999)).toBe("1 min 0 s");
  expect(duration(119999)).toBe("2 min 0 s");
  expect(duration(60000000)).toBe("1,000 min 0 s");
});
