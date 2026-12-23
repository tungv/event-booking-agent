import data from "./time-zone-map.json";

/** Dots are numbered from the top left. Every other row is half a dot over. */
export const grid = { columns: 132, rows: 72 };

// In units of half the distance between two dots.
const rowHeight = 1.75;
export const size = {
  width: grid.columns * 2 + 1,
  height: (grid.rows - 1) * rowHeight + 2,
};

export function pointOf(dot: number): [x: number, y: number] {
  const row = Math.floor(dot / grid.columns);
  const x = (dot % grid.columns) * 2 + (row % 2 ? 2 : 1);
  return [x, row * rowHeight + 1];
}

type Run = { start: number; length: number };

const runs = new Map<string, Run[]>();
const owners = new Map<number, string>();
for (const [zone, text] of Object.entries(data.zones)) {
  const list = (text.match(/\d+(\+\d+)?/g) ?? []).map((run) => {
    const [start, length = 1] = run.split("+").map(Number);
    return { start, length };
  });
  runs.set(zone, list);
  // With a "~", it's inside another zone's dot.
  if (text.startsWith("~")) continue;
  for (const { start, length } of list) {
    for (let i = 0; i < length; i++) owners.set(start + i, zone);
  }
}

export const zones = [...runs.keys()];
const renamed: Record<string, string | undefined> = data.renamed;

/** A zone's name on our list, which has new names only. */
export function listedZone(name: string): string | null {
  const zone = renamed[name] ?? name;
  return runs.has(zone) ? zone : null;
}

/** The zone of the machine this runs on. */
export function localZone(): string | null {
  return listedZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
}

export const dots: ReadonlyMap<number, string> = owners;

/**
 * An SVG path for a zone's dots, or for all of them. Each run of dots is a
 * single line. Draw it with round caps and `strokeDasharray="0 2"`.
 */
export function pathOf(zone?: string): string {
  const list = zone === undefined ? [...runs.values()].flat() : runs.get(zone);
  return (list ?? [])
    .map(({ start, length }) => {
      const [x, y] = pointOf(start);
      return `M${x} ${y}h${(length - 1) * 2 + 0.01}`;
    })
    .join("");
}

/** The zone of the closest dot, if there's one within reach. */
export function zoneNear(x: number, y: number): string | undefined {
  const reach = 5;
  const row = Math.round((y - 1) / rowHeight);
  let closest: { zone?: string; distance: number } = { distance: reach };
  for (let r = Math.max(row - 3, 0); r <= row + 3; r++) {
    const column = Math.round((x - (r % 2 ? 2 : 1)) / 2);
    for (let c = column - 3; c <= column + 3; c++) {
      if (c < 0 || c >= grid.columns) continue;
      const dot = r * grid.columns + c;
      const zone = owners.get(dot);
      if (!zone) continue;
      const [dotX, dotY] = pointOf(dot);
      const distance = Math.hypot(dotX - x, dotY - y);
      if (distance < closest.distance) closest = { zone, distance };
    }
  }
  return closest.zone;
}
