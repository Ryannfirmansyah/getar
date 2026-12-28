import { expect, it } from "vitest";
import { log } from "../src/charts";
import { depthColor } from "../src/colors";
import { dayDate, depthText, escape, month, plural } from "../src/text";

it("writes days as dates in UTC", () => {
  expect(dayDate(0)).toBe("1 January 1990");
  expect(dayDate(10_497.42)).toBe("28 September 2018");
  expect(month(5473)).toBe("Dec 2004");
});

it("writes counts and depths", () => {
  expect(plural(1, "earthquake")).toBe("1 earthquake");
  expect(plural(67168, "earthquake")).toBe("67,168 earthquakes");
  expect(depthText(0)).toBe("near the surface");
  expect(depthText(33.4)).toBe("33 km deep");
});

it("makes place names safe to show", () => {
  expect(escape(`<img src=x onerror="alert(1)"> & 'x'`)).toBe("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;x&#39;");
});

it("gives each depth its colour, also outside the scale", () => {
  expect(depthColor(-1)).toEqual([205, 45, 38]);
  expect(depthColor(70)).toEqual([214, 143, 30]);
  expect(depthColor(900)).toEqual([83, 40, 126]);
});

it("places powers of ten at equal steps", () => {
  const scale = log([1, 100], [0, 200]);
  expect([1, 10, 100].map(scale)).toEqual([0, 100, 200]);
});
