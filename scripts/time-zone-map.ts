/**
 * Draws the dotted world map in src/lib/time-zone-map.json, where every dot
 * belongs to a time zone. Run it again after a time zone database update:
 * `bun scripts/time-zone-map.ts`.
 */
import tzLookup from "@photostructure/tz-lookup";
import { grid, pointOf, size } from "../src/lib/time-zone-map";

// Antarctica is left out. Its zones can still be typed.
const [north, south] = [80, -56];
const total = grid.columns * grid.rows;
const step = {
  latitude: (north - south) / grid.rows,
  longitude: 360 / grid.columns,
};

function placeOf(dot: number) {
  const [x, y] = pointOf(dot);
  return {
    latitude: north - (y / size.height) * (north - south),
    longitude: (x * step.longitude) / 2 - 180,
  };
}

// Natural Earth's coastline, in the public domain.
type Ring = [longitude: number, latitude: number][];
type Shape = { geometry: { type: string; coordinates: unknown } };
const response = await fetch(
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_land.geojson",
);
if (!response.ok) throw new Error(`No coastline: ${response.status}`);
const coast = ((await response.json()) as { features: Shape[] }).features
  .flatMap(({ geometry }) =>
    geometry.type === "Polygon"
      ? [geometry.coordinates as Ring[]]
      : (geometry.coordinates as Ring[][]),
  )
  .flat()
  .map((ring) => ({
    ring,
    south: Math.min(...ring.map(([, latitude]) => latitude)),
    north: Math.max(...ring.map(([, latitude]) => latitude)),
  }));

/** Counts the coastlines to the east. Lakes are rings too, so they even out. */
function isLand(latitude: number, longitude: number): boolean {
  let inside = false;
  for (const { ring, south, north } of coast) {
    if (latitude < south || latitude > north) continue;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[j];
      if (
        y1 > latitude !== y2 > latitude &&
        longitude < ((x2 - x1) * (latitude - y1)) / (y2 - y1) + x1
      ) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/** The tz database's own list: country, coordinates and name of each zone. */
const list = await Bun.file("/usr/share/zoneinfo/zone.tab").text();
const zones = list
  .split("\n")
  .filter((line) => line && !line.startsWith("#"))
  .map((line) => {
    const [country, coordinates, name] = line.split("\t");
    const [latitude, longitude] = [
      ...coordinates.matchAll(/([+-])(\d{2,3})(\d{2})(\d{2})?(?=[+-]|$)/g),
    ].map(
      ([, sign, degrees, minutes, seconds = "0"]) =>
        Number(`${sign}1`) *
        (Number(degrees) + Number(minutes) / 60 + Number(seconds) / 3600),
    );
    return { country, name, latitude, longitude };
  });

function zoneAt(latitude: number, east: number): string | undefined {
  const longitude = ((east + 540) % 360) - 180;
  if (!isLand(latitude, longitude)) return undefined;
  const zone = tzLookup(latitude, longitude);
  // Northern Vietnam shares Bangkok's history, but people there look for
  // Vietnam's own zone. The clocks are the same.
  const north = latitude > 20.5 || (latitude > 18.6 && longitude > 103);
  if (zone === "Asia/Bangkok" && (north || longitude > 105.2)) {
    return "Asia/Ho_Chi_Minh";
  }
  return zone;
}

/** The zone that covers most of a dot's land, if there's enough of it. */
function mainZone(dot: number): string | undefined {
  const { latitude, longitude } = placeOf(dot);
  const votes = new Map<string, number>();
  for (const y of [-1, 0, 1]) {
    for (const x of [-1, 0, 1]) {
      const zone = zoneAt(
        latitude + (y * step.latitude) / 3,
        longitude + (x * step.longitude) / 3,
      );
      if (zone) votes.set(zone, (votes.get(zone) ?? 0) + 1);
    }
  }
  const land = [...votes.values()].reduce((sum, count) => sum + count, 0);
  if (land < 4) return undefined;
  return [...votes].sort((a, b) => b[1] - a[1])[0][0];
}

const owners = new Map<number, string>();

/** The dots closest to a zone's city, nearest first. */
function around({ latitude, longitude }: (typeof zones)[number]): number[] {
  if (latitude < south || latitude > north) return [];
  return Array.from({ length: total }, (_, dot) => {
    const at = placeOf(dot);
    const distance = Math.hypot(
      (at.latitude - latitude) / step.latitude,
      (at.longitude - longitude) / step.longitude,
    );
    return { dot, distance };
  })
    .filter(({ distance }) => distance < 2)
    .sort((a, b) => a.distance - b.distance)
    .map(({ dot }) => dot);
}

const counts = new Map<string, number>();
const count = (zone: string | undefined) => counts.get(zone ?? "") ?? 0;
const assign = (dot: number, zone: string) => {
  const before = owners.get(dot);
  if (before) counts.set(before, count(before) - 1);
  owners.set(dot, zone);
  counts.set(zone, count(zone) + 1);
};
for (let dot = 0; dot < total; dot++) {
  const zone = mainZone(dot);
  if (zone) assign(dot, zone);
}

// People point at the city that a zone is named after, so its dot goes to that
// zone, whoever else is around it. Bigger zones choose first. Islands and small
// countries without a dot yet can also take one next to it. The zones of single
// counties, like America/Indiana/Knox, stay inside their neighbor's dot.
const mainZones = new Map<string, string>();
for (const { country, name } of zones) {
  if (!mainZones.has(country)) mainZones.set(country, name);
}
const cities = new Set<number>();
const inside = new Map<string, number>();
for (const zone of zones.toSorted((a, b) => count(b.name) - count(a.name))) {
  const nearby = around(zone);
  const hasDots = count(zone.name) > 0;
  const isCounty =
    zone.name.split("/").length > 2 &&
    mainZones.get(zone.country) !== zone.name;
  const dot = nearby.slice(0, hasDots ? 1 : undefined).find((dot) => {
    const owner = owners.get(dot);
    return !cities.has(dot) && (!owner || (!isCounty && count(owner) > 1));
  });
  if (dot !== undefined && !(isCounty && !hasDots)) {
    assign(dot, zone.name);
    cities.add(dot);
  } else if (!hasDots && nearby.length > 0) {
    inside.set(zone.name, nearby[0]);
  }
}

/** Neighbors in a row become a run: "120+3" is 120, 121 and 122. */
function runs(dots: number[]): string {
  const found: { start: number; length: number }[] = [];
  for (const dot of dots) {
    const last = found.at(-1);
    const row = Math.floor(dot / grid.columns);
    if (
      last &&
      last.start + last.length === dot &&
      row === Math.floor(last.start / grid.columns)
    ) {
      last.length++;
    } else {
      found.push({ start: dot, length: 1 });
    }
  }
  return found
    .map(({ start, length }) => (length > 1 ? `${start}+${length}` : start))
    .join(" ");
}

const map: Record<string, string> = {};
for (const name of zones.map((zone) => zone.name).sort()) {
  const own = [...owners].filter(([, owner]) => owner === name);
  const home = inside.get(name);
  map[name] =
    home === undefined
      ? runs(own.map(([dot]) => dot).sort((a, b) => a - b))
      : `~${home}`;
}

// Browsers can still report a zone's old name, like Asia/Saigon.
// The database points these four at a bigger zone with the same clocks.
const respelled = {
  "Africa/Asmera": "Africa/Asmara",
  "America/Coral_Harbour": "America/Atikokan",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};
const links = await Bun.file("/usr/share/zoneinfo/tzdata.zi").text();
const renamed = Object.fromEntries(
  [...links.matchAll(/^L (\S+) (\S+)$/gm)]
    .filter(([, now, before]) => now in map && !(before in map))
    .filter(([, , before]) => before.includes("/"))
    .map(([, now, before]) => [before, now])
    .sort(),
);

await Bun.write(
  "src/lib/time-zone-map.json",
  `${JSON.stringify({ zones: map, renamed: { ...renamed, ...respelled } }, null, 2)}\n`,
);

const names = (test: (dots: string) => boolean) =>
  Object.keys(map).filter((name) => test(map[name]));
console.log(`${owners.size} dots for ${zones.length} zones`);
console.log(`Share a dot: ${names((dots) => dots.startsWith("~")).join(", ")}`);
console.log(`Off the map: ${names((dots) => dots === "").join(", ")}`);
console.log(`${Object.keys(renamed).length} old names`);
