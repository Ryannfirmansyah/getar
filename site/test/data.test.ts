import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unpack, type Findings } from "../src/data";
import { toVector } from "../src/geometry";
import { passes } from "../src/points";
import { cut, toVectors } from "../src/section";

const file = (name: string) => readFileSync(new URL(`../public/data/${name}`, import.meta.url));
const findings = JSON.parse(file("findings.json").toString()) as Findings;
const packed = file("events.bin");
const buffer = new Uint8Array(packed).buffer;
const events = unpack(buffer, findings.bounds);
const details = file("details.txt").toString().trimEnd().split("\n");

describe("the published files", () => {
  it("describe the same earthquakes", () => {
    expect(events.count).toBe(findings.events);
    expect(details).toHaveLength(findings.events);
  });

  it("are in order of time and inside the area", () => {
    const { west, east, south, north } = findings.bounds;
    for (let i = 0; i < events.count; i++) {
      const good =
        (i === 0 || events.days[i]! >= events.days[i - 1]!) &&
        events.lon[i]! >= west && events.lon[i]! <= east && events.lat[i]! >= south && events.lat[i]! <= north &&
        events.depth[i]! >= 0 && events.depth[i]! < 750 && events.mag[i]! > 3.99 && events.mag[i]! < 9.2;
      if (!good) throw new Error(`Earthquake ${i} is out of order or out of range`);
    }
  });

  it("contain the earthquake of Palu in 2018 where it happened", () => {
    const day = (Date.UTC(2018, 8, 28, 10, 2, 45) - Date.UTC(1990, 0, 1)) / 86_400_000;
    const index = events.days.findIndex((value, i) => Math.abs(value - day) < 0.01 && events.mag[i]! > 7);
    expect(events.mag[index]).toBeCloseTo(7.5, 1);
    expect(events.lon[index]).toBeCloseTo(119.85, 1);
    expect(events.lat[index]).toBeCloseTo(-0.26, 1);
    expect(details[index]).toContain("us1000h3p4");
  });

  it("agree with the counts in the findings", () => {
    const count = (minMag: number, minDepth: number, maxDepth: number) => {
      const filter = { from: 0, to: Infinity, minMag, minDepth, maxDepth };
      let total = 0;
      for (let i = 0; i < events.count; i++) if (passes(events, i, filter)) total++;
      return total;
    };
    expect(count(4, 0, 70)).toBe(findings.depths.shallow);
    expect(count(4, 70, 300)).toBe(findings.depths.intermediate);
    expect(count(4, 300, 1000)).toBe(findings.depths.deep);
    expect(count(5.5, 0, 1000)).toBe(findings.byYear.reduce((sum, row) => sum + row.m55, 0));
  });
});

describe("the slice", () => {
  it("holds the earthquakes within half its width, measured point by point", () => {
    const line = { from: { lon: 121.6, lat: 1.6 }, to: { lon: 130.2, lat: 1.2 } };
    const filter = { from: 0, to: Infinity, minMag: 5, minDepth: 0, maxDepth: 1000 };
    const found = cut(events, toVectors(events), line, 30, filter);
    // The slow way: the shortest distance to 2,000 points along the line.
    const [a, b] = [toVector(line.from), toVector(line.to)];
    const angle = Math.acos(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
    const steps = Array.from({ length: 2001 }, (_, i) => {
      const [p, q] = [Math.sin((1 - i / 2000) * angle) / Math.sin(angle), Math.sin((i / 2000) * angle) / Math.sin(angle)];
      return a.map((value, axis) => p * value + q * b[axis]!);
    });
    const slow: number[] = [];
    for (let i = 0; i < events.count; i++) {
      if (!passes(events, i, filter)) continue;
      const [x, y, z] = toVector({ lon: events.lon[i]!, lat: events.lat[i]! });
      let nearest = 0;
      let cosine = -1;
      steps.forEach((step, k) => {
        const value = x * step[0]! + y * step[1]! + z * step[2]!;
        if (value > cosine) [cosine, nearest] = [value, k];
      });
      if (nearest > 0 && nearest < 2000 && Math.acos(Math.min(1, cosine)) * 6371 <= 30) slow.push(i);
    }
    expect(slow.length).toBeGreaterThan(100);
    // The two ways may disagree on a few earthquakes right at the edge.
    const difference = found.filter(({ index }) => !slow.includes(index)).length + slow.filter((i) => !found.some(({ index }) => index === i)).length;
    expect(difference).toBeLessThanOrEqual(2);
  });
});

it("refuses a file that was cut off", () => {
  expect(() => unpack(buffer.slice(0, 1000), findings.bounds)).toThrow("incomplete");
});
