// Cuts the coastlines and plate boundaries of the study area out of two world files.
// Run it again only when the area changes: npm run basemap
//
// Coastlines: Natural Earth, 1:10 million, public domain (npm package world-atlas).
// Plate boundaries: Bird (2003), PB2002, converted by Hugo Ahlenius, ODC Attribution License.
import { readFile, writeFile } from "node:fs/promises";
import { feature } from "topojson-client";

const BOUNDS = { west: 94, south: -12, east: 142, north: 7 };
const PLATES = "https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_boundaries.json";

/** Sutherland-Hodgman: cuts a ring along each side of the box in turn. */
function clipRing(ring) {
  const { west, south, east, north } = BOUNDS;
  const sides = [
    [0, west, 1],
    [0, east, -1],
    [1, south, 1],
    [1, north, -1],
  ];
  return sides.reduce((points, [axis, limit, sign]) => {
    const inside = (p) => (p[axis] - limit) * sign >= 0;
    const cut = [];
    points.forEach((point, index) => {
      const before = points.at(index - 1);
      if (inside(point) !== inside(before)) {
        const t = (limit - before[axis]) / (point[axis] - before[axis]);
        cut.push([before[0] + t * (point[0] - before[0]), before[1] + t * (point[1] - before[1])]);
      }
      if (inside(point)) cut.push(point);
    });
    return cut;
  }, ring);
}

/** Flat list of coordinates in hundredths of a degree, without repeats. */
function compact(points) {
  const flat = [];
  for (const [x, y] of points) {
    const next = [Math.round(x * 100), Math.round(y * 100)];
    if (next[0] !== flat.at(-2) || next[1] !== flat.at(-1)) flat.push(...next);
  }
  return flat;
}

const world = JSON.parse(await readFile(new URL("../node_modules/world-atlas/land-10m.json", import.meta.url), "utf8"));
const land = feature(world, world.objects.land)
  .features.flatMap(({ geometry }) => (geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates))
  // The first ring of a polygon is its coast; the others are lakes, too small to matter here.
  .map(([coast]) => compact(clipRing(coast)))
  .filter((ring) => ring.length >= 8);

const near = ([x, y]) => x >= BOUNDS.west - 1 && x <= BOUNDS.east + 1 && y >= BOUNDS.south - 1 && y <= BOUNDS.north + 1;
const response = await fetch(PLATES);
if (!response.ok) throw new Error(`Plate boundaries: ${response.status}`);
const plates = (await response.json()).features.flatMap(({ geometry }) => {
  const parts = [[]];
  for (const point of geometry.coordinates) near(point) ? parts.at(-1).push(point) : parts.at(-1).length > 0 && parts.push([]);
  return parts.filter((part) => part.length > 1).map(compact);
});

await writeFile(new URL("../src/basemap.json", import.meta.url), JSON.stringify({ land, plates }));
console.log(`${land.length} coasts and ${plates.length} plate boundaries`);
