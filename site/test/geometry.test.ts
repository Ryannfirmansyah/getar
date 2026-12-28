import { describe, expect, it } from "vitest";
import { lineLength, slicer, strip, toVector } from "../src/geometry";

const equator = { from: { lon: 100, lat: 0 }, to: { lon: 110, lat: 0 } };
const degree = (6371 * Math.PI) / 180;

describe("lineLength", () => {
  it("follows the surface of the Earth", () => {
    expect(lineLength(equator)).toBeCloseTo(10 * degree, 6);
    // Jakarta to Makassar is about 1,400 km.
    expect(lineLength({ from: { lon: 106.85, lat: -6.21 }, to: { lon: 119.42, lat: -5.15 } })).toBeCloseTo(1396, -1);
  });
});

describe("slicer", () => {
  const at = (lon: number, lat: number, line = equator) => slicer(line)(...toVector({ lon, lat }));

  it("measures along the line and to its side", () => {
    const [along, aside] = at(103, 1);
    expect(along).toBeCloseTo(3 * degree, 3);
    expect(Math.abs(aside)).toBeCloseTo(degree, 3);
  });

  it("tells the two sides apart", () => expect(Math.sign(at(103, 1)[1])).toBe(-Math.sign(at(103, -1)[1])));
  it("is negative before the start", () => expect(at(99, 0)[0]).toBeCloseTo(-degree, 3));
  it("runs the other way when the ends are swapped", () => {
    expect(at(103, 0, { from: equator.to, to: equator.from })[0]).toBeCloseTo(7 * degree, 3);
  });
});

describe("strip", () => {
  it("has its corners at the chosen distance from the line", () => {
    const line = { from: { lon: 109.2, lat: -11.2 }, to: { lon: 111.4, lat: -4.3 } };
    const locate = slicer(line);
    const places = strip(line, 30).map((corner) => locate(...toVector(corner)));
    expect(places.map(([, aside]) => Math.round(aside))).toEqual([30, 30, -30, -30]);
    expect(places[0]![0]).toBeCloseTo(0, 3);
    expect(places[1]![0]).toBeCloseTo(lineLength(line), 3);
  });
});
