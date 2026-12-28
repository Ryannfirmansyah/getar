import "@fontsource/atkinson-hyperlegible-next/400.css";
import "@fontsource/atkinson-hyperlegible-next/500.css";
import "@fontsource/atkinson-hyperlegible-next/600.css";
import "./style.css";
import { css, depthColor } from "./colors";
import { eventPage, loadData, loadDetail, type Events, type Findings } from "./data";
import { showFindings } from "./findings";
import type { Line } from "./geometry";
import { QuakeMap } from "./map";
import { passes, type Filter } from "./points";
import { Section } from "./section";
import { dayDate, depthText, escape, month, number, plural } from "./text";

const find = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Places where the shape below ground is worth seeing. */
const PRESETS: { name: string; line: Line; width: number; text: string }[] = [
  {
    name: "Java",
    width: 120,
    line: { from: { lon: 109.2, lat: -11.2 }, to: { lon: 111.4, lat: -4.3 } },
    text: "The Australian plate slides under Java at the trench in the south, then bends down steeply. Hardly any earthquakes mark it between 300 and 500 km down, and then they return.",
  },
  {
    name: "Molucca Sea",
    width: 60,
    line: { from: { lon: 121.6, lat: 1.6 }, to: { lon: 130.2, lat: 1.2 } },
    text: "One small plate sinks on both sides at once, west under Sulawesi and east under Halmahera. The two halves hang down like an upside-down V. Few places on Earth have this.",
  },
  {
    name: "Banda Sea",
    width: 60,
    line: { from: { lon: 126.2, lat: -10.8 }, to: { lon: 127.2, lat: -3.2 } },
    text: "Here the plate that sinks carries the edge of the Australian continent with it. The plate bends around the Banda Sea like the bowl of a spoon.",
  },
  {
    name: "Sumatra",
    width: 100,
    line: { from: { lon: 98.2, lat: -4.2 }, to: { lon: 103.6, lat: 1.2 } },
    text: "The plate goes down at a low angle, so the part near the surface that locks and slips is very wide. This boundary broke in the great earthquakes of 2004, 2005 and 2007.",
  },
  {
    name: "Palu",
    width: 60,
    line: { from: { lon: 117.4, lat: -0.9 }, to: { lon: 122.6, lat: -0.9 } },
    text: "Under the west of Sulawesi nearly all earthquakes stay near the surface. Two blocks of crust slide past each other along the Palu-Koro fault, which broke in 2018.",
  },
];

const DEPTH_CHOICES = [
  { name: "All", low: 0, high: 1000 },
  { name: "0 to 70 km", low: 0, high: 70 },
  { name: "70 to 300 km", low: 70, high: 300 },
  { name: "Below 300 km", low: 300, high: 1000 },
];

function explore(events: Events, findings: Findings): void {
  find("explorer").hidden = false;
  const last = Math.ceil(events.days[events.count - 1]!);
  const filter: Filter = { from: 0, to: last, minMag: 4, minDepth: 0, maxDepth: 1000 };
  let line: Line = PRESETS[1]!.line;
  let preset: (typeof PRESETS)[number] | null = PRESETS[1]!;
  let halfWidth = 30;
  let playing = 0;

  const map = new QuakeMap({
    root: find("map"),
    events,
    bounds: findings.bounds,
    cities: findings.cities,
    line,
    onLine: (next) => {
      preset = null;
      setLine(next);
    },
    onPick: pick,
  });
  const section = new Section(find("section"), events, pick);

  /* ---------- Slice ---------- */

  function showSlice(): void {
    const { count, length, deepest } = section.update(line, halfWidth, filter);
    const facts = `${plural(count, "earthquake")} along ${number(Math.round(length))} km${count > 0 ? `, down to ${number(Math.round(deepest))} km` : ""}.`;
    find("slice-text").textContent = preset ? `${preset.text} ${facts}` : `${facts} Drag A and B on the map to cut somewhere else.`;
    find("section").setAttribute("aria-label", `Earthquakes by depth along the line: ${facts}`);
    for (const button of find("presets").children) button.setAttribute("aria-pressed", String(button.textContent === preset?.name));
  }

  function setLine(next: Line): void {
    line = next;
    map.setLine(line, halfWidth);
    showSlice();
  }

  for (const choice of PRESETS) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = choice.name;
    button.addEventListener("click", () => {
      preset = choice;
      line = choice.line;
      width.valueAsNumber = choice.width;
      showWidth();
      map.show(line);
      void pick(null);
    });
    find("presets").append(button);
  }
  const width = find<HTMLInputElement>("width");
  const showWidth = () => {
    halfWidth = width.valueAsNumber / 2;
    find("width-value").textContent = `${width.value} km`;
    map.setLine(line, halfWidth);
    showSlice();
  };
  width.addEventListener("input", showWidth);

  /* ---------- One earthquake ---------- */

  let asked = 0;
  let chosen: number | null = null;
  async function pick(index: number | null): Promise<void> {
    const card = find("card");
    const turn = ++asked;
    chosen = index;
    map.pick(index);
    section.pick(index);
    card.hidden = index === null;
    if (index === null) return;
    const facts = `<strong>Magnitude ${events.mag[index]!.toFixed(1)}</strong><span>${dayDate(events.days[index]!)}, ${depthText(events.depth[index]!)}</span>`;
    const close = `<button type="button" aria-label="Close">×</button>`;
    card.innerHTML = facts + close;
    try {
      const { id, place } = await loadDetail(index);
      // Someone may have chosen another earthquake while this one was loading.
      if (turn !== asked) return;
      card.innerHTML = `${facts}<span>${escape(place)}</span><a href="${eventPage(id)}">USGS page</a>${close}`;
    } catch {
      if (turn === asked) card.innerHTML = `${facts}<span>The name of the place could not be loaded.</span>${close}`;
    }
  }
  find("card").addEventListener("click", (event) => {
    if ((event.target as Element).closest("button")) void pick(null);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !find("card").hidden) void pick(null);
  });

  /* ---------- Time, size and depth ---------- */

  const from = find<HTMLInputElement>("from");
  const to = find<HTMLInputElement>("to");
  for (const input of [from, to]) Object.assign(input, { min: "0", max: String(last), step: "1" });
  to.value = String(last);
  from.value = "0";

  let bins = new Uint32Array(1);
  /** Counts everything except the time range, for the bars behind the time sliders. */
  function count(): void {
    bins = new Uint32Array(Math.max(1, Math.round(last / 91.3)));
    const whole = { ...filter, from: 0, to: last };
    for (let index = 0; index < events.count; index++) {
      if (passes(events, index, whole)) bins[Math.min(bins.length - 1, Math.floor((events.days[index]! / last) * bins.length))]!++;
    }
  }

  function drawHistogram(): void {
    const canvas = find<HTMLCanvasElement>("histogram");
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(canvas.clientWidth * ratio);
    canvas.height = Math.round(canvas.clientHeight * ratio);
    const context = canvas.getContext("2d")!;
    // The square root keeps ordinary quarters visible next to those after a great earthquake.
    const tallest = Math.sqrt(Math.max(1, ...bins));
    const step = canvas.width / bins.length;
    bins.forEach((count, index) => {
      const middle = ((index + 0.5) / bins.length) * last;
      const height = (Math.sqrt(count) / tallest) * canvas.height;
      context.fillStyle = middle >= filter.from && middle <= filter.to ? "#5d7680" : "#c3ced3";
      context.fillRect(index * step, canvas.height - height, Math.max(1, step - ratio * 0.6), height);
    });
  }

  let sliceTimer = 0;
  function refresh(fresh = 0): void {
    map.update(filter, fresh);
    // An earthquake that is no longer shown is no longer chosen.
    if (chosen !== null && !passes(events, chosen, filter)) void pick(null);
    drawHistogram();
    find("period").textContent = `${month(filter.from)} to ${month(filter.to)}`;
    from.setAttribute("aria-valuetext", month(filter.from));
    to.setAttribute("aria-valuetext", month(filter.to));
    find("size-value").textContent = filter.minMag.toFixed(1);
    // The slice is heavier to draw, so while playing it follows a little later.
    if (!playing) showSlice();
    else if (!sliceTimer) sliceTimer = window.setTimeout(() => ((sliceTimer = 0), showSlice()), 120);
    if (playing) {
      find("status").textContent = "A year passes each second. New earthquakes appear large and then shrink.";
    } else {
      let shown = 0;
      for (let index = 0; index < events.count; index++) if (passes(events, index, filter)) shown++;
      find("status").textContent = `${plural(shown, "earthquake")} on the map. The colour shows the depth, the size shows the magnitude.`;
    }
  }

  const readRange = (moved: HTMLInputElement) => {
    stop();
    // The two ends push each other instead of crossing.
    if (from.valueAsNumber > to.valueAsNumber - 30) {
      if (moved === from) from.valueAsNumber = Math.max(0, to.valueAsNumber - 30);
      else to.valueAsNumber = Math.min(last, from.valueAsNumber + 30);
    }
    filter.from = from.valueAsNumber;
    filter.to = to.valueAsNumber;
    refresh();
  };
  from.addEventListener("input", () => readRange(from));
  to.addEventListener("input", () => readRange(to));
  find<HTMLInputElement>("size").addEventListener("input", (event) => {
    filter.minMag = (event.target as HTMLInputElement).valueAsNumber;
    count();
    refresh();
  });

  DEPTH_CHOICES.forEach(({ name, low, high }, index) => {
    const label = document.createElement("label");
    const input = Object.assign(document.createElement("input"), { type: "radio", name: "depth", checked: index === 0 });
    input.addEventListener("change", () => {
      filter.minDepth = low;
      filter.maxDepth = high;
      count();
      refresh();
    });
    const swatch = document.createElement("i");
    const shades = index === 0 ? [0, 70, 150, 300, 600] : [low, (low + Math.min(high, 660)) / 2, Math.min(high, 660)];
    swatch.style.background = `linear-gradient(90deg, ${shades.map((depth) => css(depthColor(depth))).join(", ")})`;
    label.append(input, swatch, name);
    find("depths").append(label);
  });

  /* ---------- Playing ---------- */

  const play = find<HTMLButtonElement>("play");
  function stop(): void {
    if (!playing) return;
    cancelAnimationFrame(playing);
    playing = 0;
    play.textContent = "Play";
    refresh();
  }
  play.addEventListener("click", () => {
    if (playing) return stop();
    // At the end, start again from the beginning of the chosen range.
    if (filter.to >= last - 1) filter.to = filter.from;
    play.textContent = "Pause";
    let before = performance.now();
    const step = (now: number) => {
      // A year passes each second. After a pause, such as a visit to another tab, it goes on where it was.
      filter.to = Math.min(last, filter.to + (Math.min(100, Math.max(0, now - before)) / 1000) * 365.25);
      before = now;
      to.valueAsNumber = filter.to;
      refresh(75);
      if (filter.to >= last) stop();
      else playing = requestAnimationFrame(step);
    };
    playing = requestAnimationFrame(step);
  });

  find("zoom-in").addEventListener("click", () => map.zoomBy(1.6));
  find("zoom-out").addEventListener("click", () => map.zoomBy(1 / 1.6));
  new ResizeObserver(() => drawHistogram()).observe(find("histogram").parentElement!);
  count();
  showWidth();
  refresh();
}

async function start(): Promise<void> {
  try {
    const { findings, events } = await loadData();
    showFindings(find("findings"), findings);
    try {
      explore(events, findings);
    } catch (error) {
      // Without WebGL the findings are still worth reading.
      find("explorer").hidden = true;
      find("status").textContent = `${(error as Error).message}. The findings below work without it.`;
    }
    // The page grew after the browser looked for the part named in the address.
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  } catch (error) {
    find("status").textContent = `The data could not be loaded. ${(error as Error).message}`;
  }
}

void document.fonts.ready.then(start);
