import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Findings } from "../src/data";
import { expectedCount, findingsHtml } from "../src/findings";

const findings = JSON.parse(readFileSync(new URL("../public/data/findings.json", import.meta.url)).toString()) as Findings;
const html = findingsHtml(findings);
const text = html.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/* The numbers in the sentences are worked out again here, in another way than on the page. */
describe("the sentences", () => {
  it("compare the last ten full years with the first five", () => {
    const years = findings.byYear.map((row) => row.all);
    const growth = mean(years.slice(-11, -1)) / mean(years.slice(0, 5));
    expect(text).toContain(`about ${growth.toFixed(1)} times as many earthquakes a year`);
  });

  it("say how far the count of magnitude 5.0 to 5.4 fell, while larger ones went on", () => {
    const count = (key: "m5" | "m55", from: number) => mean(findings.byYear.filter((row) => row.year >= from && row.year < from + 5).map((row) => row[key]));
    const kept = count("m5", 1995) / count("m5", 1990);
    expect(kept).toBeGreaterThan(0.45);
    expect(kept).toBeLessThan(0.55);
    expect(text).toContain("fell by about half");
    expect(count("m55", 1995) / count("m55", 1990)).toBeGreaterThan(0.8);
  });

  it("give shares as percentages of the right things", () => {
    const { deep, shallow } = findings.sizes.groups;
    expect(text).toContain(`${((100 * deep.reached[1]) / deep.reached[0]).toFixed(0)}% also reach 7`);
    expect(text).toContain(`Near the surface it is ${((100 * shallow.reached[1]) / shallow.reached[0]).toFixed(0)}%`);
    expect(text).toContain(`puts ${(100 * findings.clusters.inWindows).toFixed(0)}% of the list`);
  });

  it("claim only what the numbers bear out", () => {
    const { tests } = findings.clusters;
    // "as evenly as chance would do it", and "some clustering is left" below that
    expect(tests.at(-1)!.after.p).toBeGreaterThan(0.05);
    expect(tests[0]!.after.p).toBeLessThan(0.05);
    // "The deep value is the lowest in every row"
    for (const row of findings.sizes.sensitivity) expect(row.deep.b).toBeLessThan(Math.min(row.shallow.b, row.intermediate.b));
    // "above all 2005"
    expect([...findings.byYear].sort((a, b) => b.all - a.all)[0]!.year).toBe(2005);
  });

  it("have no holes", () => expect(html).not.toMatch(/NaN|undefined|Infinity|null/));
});

describe("the fitted size law", () => {
  it("starts at the number of earthquakes it was fitted to", () => {
    for (const { fit, cumulative } of Object.values(findings.sizes.groups)) {
      expect(fit.count).toBe(cumulative[0]);
      // Within one percent, because the published values are rounded.
      expect(Math.abs(expectedCount(fit, fit.mc) / fit.count - 1)).toBeLessThan(0.01);
    }
  });

  it("follows the counts further up", () => {
    const { fit, cumulative } = findings.sizes.groups.shallow;
    const at = findings.sizes.magnitudes.indexOf(6.5);
    expect(expectedCount(fit, 6.5) / cumulative[at]!).toBeGreaterThan(0.85);
    expect(expectedCount(fit, 6.5) / cumulative[at]!).toBeLessThan(1.15);
  });
});
