import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto("./");
  await expect(page.locator("#status")).toContainText("earthquakes on the map");
  return problems;
};
const shown = async (page: Page) => Number((await page.locator("#status").innerText()).match(/^[\d,]+/)![0].replaceAll(",", ""));
const slide = (page: Page, id: string, value: number) =>
  page.locator(`#${id}`).evaluate((input: HTMLInputElement, next) => {
    input.valueAsNumber = next;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);

/** Where a place is on the screen while the map has not been moved. */
const locate = async (page: Page, lon: number, lat: number) => {
  const { width, height } = (await page.locator("#map").boundingBox())!;
  const scale = Math.max(width / 48, height / 19);
  return { x: width / 2 + (lon - 118) * scale, y: height / 2 - (lat + 2.5) * scale };
};

test("filters by depth, size and time", async ({ page }) => {
  const problems = await open(page);
  const all = await shown(page);
  const parts: number[] = [];
  for (const name of ["0 to 70 km", "70 to 300 km", "Below 300 km"]) {
    await page.getByRole("radio", { name }).check();
    parts.push(await shown(page));
  }
  expect(parts.reduce((sum, part) => sum + part)).toBe(all);
  await page.getByRole("radio", { name: "All" }).check();
  await slide(page, "size", 7);
  expect(await shown(page)).toBeLessThan(120);
  await slide(page, "to", 365);
  await expect(page.locator("#period")).toHaveText("Jan 1990 to Jan 1991");
  expect(await shown(page)).toBeLessThan(10);
  expect(problems).toEqual([]);
});

test("the two ends of the time range cannot cross", async ({ page }) => {
  await open(page);
  await slide(page, "to", 1000);
  await slide(page, "from", 5000);
  expect(await page.locator("#from").inputValue()).toBe("970");
});

test("tells about a chosen earthquake", async ({ page }) => {
  await open(page);
  await slide(page, "size", 7.4);
  await page.locator("#map").click({ position: await locate(page, 119.846, -0.256) });
  const card = page.locator("#card");
  await expect(card).toContainText("Magnitude 7.5");
  await expect(card).toContainText("28 September 2018");
  await expect(card.getByRole("link")).toHaveAttribute("href", /us1000h3p4/);
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
});

/** How orange the picture is at the dot of Palu 2018, and a little beside it, where the map is pale. */
async function paluColors(page: Page): Promise<[dot: number, beside: number]> {
  const { x, y } = await locate(page, 119.846, -0.256);
  const image = (await page.locator("#map").screenshot()).toString("base64");
  return page.evaluate(
    async ([data, x, y]) => {
      const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = new OffscreenCanvas(picture.width, picture.height).getContext("2d")!;
      context.drawImage(picture, 0, 0);
      const orange = (away: number) => {
        const [red, , blue] = context.getImageData(Math.round(x + away), Math.round(y - away), 1, 1).data;
        return red! - blue!;
      };
      return [orange(0), orange(14)] as [number, number];
    },
    [image, x, y] as const,
  );
}

test("draws each earthquake where the map says it is", async ({ page }) => {
  await open(page);
  await slide(page, "size", 7.4);
  await expect.poll(async () => (await paluColors(page))[0]).toBeGreaterThan(120);
  expect((await paluColors(page))[1]).toBeLessThan(40);
});

test("puts the ends of the slice where the line says", async ({ page }) => {
  await open(page);
  const map = (await page.locator("#map").boundingBox())!;
  const handle = (await page.getByRole("button", { name: /^Start of the slice/ }).boundingBox())!;
  const { x, y } = await locate(page, 121.6, 1.6);
  expect(handle.x + handle.width / 2 - map.x).toBeCloseTo(x, 0);
  expect(handle.y + handle.height / 2 - map.y).toBeCloseTo(y, 0);
});

test("comes back after the graphics card was taken away", async ({ page }) => {
  await open(page);
  await slide(page, "size", 7.4);
  await expect.poll(async () => (await paluColors(page))[0]).toBeGreaterThan(120);
  const loss = await page.evaluateHandle(
    () => document.querySelectorAll<HTMLCanvasElement>("#map canvas")[1]!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!,
  );
  await loss.evaluate((extension) => extension.loseContext());
  await expect.poll(async () => (await paluColors(page))[0]).toBeLessThan(40);
  await loss.evaluate((extension) => extension.restoreContext());
  await expect.poll(async () => (await paluColors(page))[0]).toBeGreaterThan(120);
});

test("can be used without a mouse", async ({ page }) => {
  await open(page);
  await slide(page, "size", 7.4);
  await page.getByRole("button", { name: "Palu" }).click();
  await page.locator("#map").focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page.locator("#card")).toContainText("Magnitude 7.5");
  // Below 300 km there is no such earthquake, so the card goes away.
  await page.getByRole("radio", { name: "Below 300 km" }).check();
  await expect(page.locator("#card")).toBeHidden();

  const start = page.getByRole("button", { name: /^Start of the slice/ });
  await start.focus();
  for (let press = 0; press < 12; press++) await page.keyboard.press("Shift+ArrowLeft");
  await expect(start).toBeFocused();
  await expect(start).toBeInViewport();
});

test("shrugs off an address with an odd ending", async ({ page }) => {
  await page.goto("./#/x");
  await expect(page.locator("#status")).toContainText("earthquakes on the map");
});

test("cuts where the line is put, by mouse and by keyboard", async ({ page }) => {
  await open(page);
  const text = page.locator("#slice-text");
  await page.getByRole("button", { name: "Java", exact: true }).click();
  await expect(text).toContainText("slides under Java");
  const before = await text.innerText();
  const start = page.getByRole("button", { name: /^Start of the slice/ });
  await start.focus();
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(text).toContainText("Drag A and B");
  expect(await text.innerText()).not.toBe(before);
  await expect(page.getByRole("button", { name: "Java", exact: true })).toHaveAttribute("aria-pressed", "false");

  const beforeDrag = await text.innerText();
  const box = (await start.boundingBox())!;
  await page.mouse.move(box.x + 15, box.y + 15);
  await page.mouse.down();
  await page.mouse.move(box.x - 60, box.y - 40, { steps: 4 });
  await page.mouse.up();
  await expect(text).not.toHaveText(beforeDrag);
});

test("plays through the years and stops at the end", async ({ page }) => {
  await open(page);
  await slide(page, "from", 13_000);
  const end = await page.locator("#period").innerText();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#period")).toHaveText(end);
});

test("draws the decay of the earthquake that is picked", async ({ page }) => {
  await open(page);
  await expect(page.locator("#decay-text")).toContainText("26 December 2004");
  await page.getByRole("combobox").selectOption({ index: 1 });
  await expect(page.locator("#decay-text")).toContainText("12 September 2007");
});

test("keeps the findings readable without WebGL", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === "webgl2" ? null : (original as (...args: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof original;
  });
  await page.goto("./");
  await expect(page.locator("#status")).toContainText("The findings below work without it");
  await expect(page.locator("#explorer")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Method and limits" })).toBeVisible();
});

test("says so when the data does not arrive", async ({ page }) => {
  await page.route("**/events.bin", (route) => route.abort());
  await page.goto("./");
  await expect(page.locator("#status")).toContainText("could not be loaded");
});

for (const width of [1360, 390]) {
  test(`is accessible and fits a screen of ${width} pixels`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]!.html}`)).toEqual([]);
  });
}
