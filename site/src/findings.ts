import { linear, log, path, svg, xAxis, yAxis, type Frame } from "./charts";
import { css, depthColor } from "./colors";
import { eventPage, type City, type Findings, type Group, type Sequence } from "./data";
import { date, escape, number, percent, plural } from "./text";

const GROUPS: { name: Group; label: string; color: string }[] = [
  { name: "shallow", label: "0 to 70 km", color: css(depthColor(15)) },
  { name: "intermediate", label: "70 to 300 km", color: css(depthColor(150)) },
  { name: "deep", label: "Below 300 km", color: css(depthColor(500)) },
];
const colorOf = (name: Group) => GROUPS.find((group) => group.name === name)!.color;
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const table = (label: string, body: string) => `<div class="table-wrap" role="region" aria-label="${label}" tabindex="0">${body}</div>`;

/* ---------- What changed was the measuring ---------- */

function network({ byYear, last, steadySince }: Findings): string {
  // The last year may not be over, so it is drawn but not used in the comparison.
  const full = byYear.slice(0, -1);
  const between = (from: number, to: number, key: "all" | "m5" | "m55") =>
    mean(full.filter((row) => row.year >= from && row.year <= to).map((row) => row[key]));
  const lastTen = full.at(-10)!.year;
  const growth = between(lastTen, Infinity, "all") / between(0, 1994, "all");
  const step = 1 - between(1995, 1999, "m5") / between(0, 1994, "m5");

  /** Charts under each other, because the large events would vanish on the scale of the small ones. */
  const panel = (key: "all" | "m5" | "m55", height: number, unit: number, bottom: number, label: string) => {
    const frame: Frame = { width: 720, height, top: 14, right: 12, bottom, left: 66 };
    const x = linear([byYear[0]!.year, byYear.at(-1)!.year + 1], [frame.left, frame.width - frame.right]);
    const top = Math.ceil(Math.max(...byYear.map((row) => row[key])) / unit) * unit;
    const y = linear([0, top], [frame.height - frame.bottom, frame.top]);
    const bars = byYear
      .map(
        (row) =>
          `<rect class="bar-${key}" x="${(x(row.year) + 1).toFixed(1)}" width="${(x(row.year + 1) - x(row.year) - 2).toFixed(1)}" y="${y(row[key]).toFixed(1)}" height="${(y(0) - y(row[key])).toFixed(1)}"><title>${row.year}: ${number(row[key])}</title></rect>`,
      )
      .join("");
    const ticks = Array.from({ length: top / unit + 1 }, (_, index) => index * unit);
    const years = bottom > 20 ? byYear.filter((row) => row.year % 5 === 0).map((row) => row.year) : [];
    return svg(frame, label, yAxis(frame, y, ticks, number) + bars + xAxis(frame, (year) => x(year + 0.5), years));
  };
  return `
    <section>
      <h2>The list changed because the measuring changed</h2>
      <p>In recent years the catalogue holds about ${growth.toFixed(1)} times as many earthquakes a year as in the early 1990s. That is not the ground becoming restless. The network began to catch smaller events, mostly in the middle of the 1990s and after 2004.</p>
      <p>The second chart holds the opposite trap. In ${steadySince} the number of earthquakes between magnitude 5.0 and 5.4 fell by ${step > 0.45 && step < 0.55 ? "about half" : percent(step, 1)}, and it stayed low for years. Larger ones went on as before. The likeliest cause is a change in how sizes were worked out, not in the Earth. That is why comparisons over time on this page start in ${steadySince} or at magnitude 5.5.</p>
      <figure>
        <p class="panel">All earthquakes of magnitude 4 or more, each year</p>
        ${panel("all", 200, 1000, 10, "All earthquakes recorded each year. The number more than doubles.")}
        <p class="panel">Magnitude 5.0 to 5.4</p>
        ${panel("m5", 130, 100, 10, `Earthquakes of magnitude 5.0 to 5.4 each year. The number falls by about half in ${steadySince}.`)}
        <p class="panel">Magnitude 5.5 or more</p>
        ${panel("m55", 150, 50, 38, "Earthquakes of magnitude 5.5 or more each year. The number does not grow.")}
        <figcaption>Years with great earthquakes stand out in all three, above all 2005, when the aftershocks off Sumatra filled the list. The data ends on ${date(last)}.</figcaption>
      </figure>
    </section>`;
}

/* ---------- Clusters ---------- */

function clusters({ clusters: { inWindows, inWindowsShuffled, triggered, falseShare, tests }, steadyMagnitude, steadySince }: Findings): string {
  const p = (value: number) => (value < 0.001 ? "under 0.001" : value.toFixed(value < 0.1 ? 3 : 2));
  const largest = tests.at(-1)!;
  return `
    <section>
      <h2>Aftershocks are easy to overcount</h2>
      <p>The classic way to find aftershocks draws a window in space and time around every larger earthquake. Here it puts ${percent(inWindows, 1)} of the list inside one. But it also catches ${percent(inWindowsShuffled, 1)} when the dates are shuffled, so that no earthquake can have followed another. Under a country this busy, most of what falls into a window is there by coincidence.</p>
      <p>A stricter test asks whether an earthquake came closer to an earlier one, in time and distance, than ${percent(1 - falseShare, 1)} of those in the shuffled lists. From magnitude ${steadyMagnitude} up, ${percent(triggered, 1)} did, where chance alone would give ${percent(falseShare, 1)}.</p>
      <p>From magnitude ${largest.magnitude} up, the earthquakes that remain are spread over the years as evenly as chance would do it. Nothing in those counts says that a large one is due after a quiet time.</p>
      ${table(
        "Evenness of the quarters",
        `<table>
          <caption>How uneven the quarters since ${steadySince} are. 1 means as uneven as chance</caption>
          <thead><tr><th scope="col">Magnitude</th><th scope="col">All</th><th scope="col">Without the triggered ones</th><th scope="col">p-value</th></tr></thead>
          <tbody>${tests
            .map(
              (test) =>
                `<tr><th scope="row">${test.magnitude.toFixed(1)} or more</th><td>${test.before.dispersion.toFixed(1)}</td><td>${test.after.dispersion.toFixed(2)}</td><td>${p(test.after.p)}</td></tr>`,
            )
            .join("")}</tbody>
        </table>`,
      )}
      <p class="note">The p-value is how often pure chance would look at least this uneven. Below magnitude ${largest.magnitude} some clustering is left. Late aftershocks of the greatest earthquakes are a likely reason: they go on for years, and the strict test misses many of them.</p>
    </section>`;
}

/* ---------- Deep and shallow ---------- */

function depths({ aftershocksByDepth: { shallow, deep }, steadyMagnitude }: Findings): string {
  const frame: Frame = { width: 720, height: 176, top: 10, right: 16, bottom: 38, left: 152 };
  const most = Math.max(...shallow.counts, ...deep.counts);
  // The square root spreads the many small counts and still has a place for zero.
  const x = (value: number) => linear([0, Math.sqrt(most)], [frame.left, frame.width - frame.right])(Math.sqrt(value));
  const lane = (name: "shallow" | "deep", counts: number[], middle: number) => {
    const stacks = new Map<number, number>();
    const dots = counts
      .map((count) => {
        const column = Math.round((x(count) - frame.left) / 9);
        const level = stacks.get(column) ?? 0;
        stacks.set(column, level + 1);
        const offset = (level % 2 === 0 ? 1 : -1) * Math.ceil(level / 2) * 9;
        return `<circle cx="${frame.left + column * 9}" cy="${middle + offset}" r="4" fill="${colorOf(name)}"><title>${plural(count, "aftershock")}</title></circle>`;
      })
      .join("");
    return `<line class="grid" x1="${frame.left}" x2="${frame.width - frame.right}" y1="${middle}" y2="${middle}"/><text class="label" x="0" y="${middle}" dy="0.35em">${GROUPS.find((group) => group.name === name)!.label}</text>${dots}`;
  };
  return `
    <section>
      <h2>Deep earthquakes have few aftershocks</h2>
      <p>A large earthquake near the surface is followed by a crowd. Of ${shallow.events} with magnitude 7 or more, half had at least ${number(shallow.median)} aftershocks of magnitude ${steadyMagnitude} or more within a year. Of the ${deep.events} that broke more than 300 km down, ${deep.none} had none at all, and the most any of them had was ${Math.max(...deep.counts)}. At that depth rock is too hot and under too much pressure to break the way it does near the surface. How it breaks instead is still an open question.</p>
      <figure>
        ${svg(
          frame,
          `Aftershocks per large earthquake. Shallow: median ${shallow.median}, up to ${Math.max(...shallow.counts)}. Deep: median ${deep.median}, up to ${Math.max(...deep.counts)}.`,
          lane("shallow", shallow.counts, 52) +
            lane("deep", deep.counts, 116) +
            xAxis(
              frame,
              x,
              [0, 5, 20, 50, 100, 200, 300, 400, 500].filter((tick) => tick <= most),
            ),
        )}
        <figcaption>Each dot is one earthquake of magnitude 7 or more, placed by its number of aftershocks in the first year. One that struck close to a larger one counts with that one.</figcaption>
      </figure>
    </section>`;
}

/* ---------- Sizes ---------- */

function sizes({ sizes: { magnitudes, groups, sensitivity }, steadySince }: Findings): string {
  const frame: Frame = { width: 720, height: 340, top: 14, right: 16, bottom: 38, left: 72 };
  const x = linear([magnitudes[0]!, 9.2], [frame.left, frame.width - frame.right]);
  const y = log([0.7, 3000], [frame.height - frame.bottom, frame.top]);
  const lines = GROUPS.map(({ name, color }) => {
    const { cumulative, fit } = groups[name];
    const dots = cumulative
      .map((count, index) =>
        count > 0 && cumulative[index + 1] !== count
          ? `<circle cx="${x(magnitudes[index]!).toFixed(1)}" cy="${y(count).toFixed(1)}" r="3" fill="${color}"/>`
          : "",
      )
      .join("");
    const expected = (mag: number) => expectedCount(fit, mag);
    const end = Math.min(9.1, fit.a / fit.b + 0.05);
    return `<path d="${path([
      [x(fit.mc), y(expected(fit.mc))],
      [x(end), y(expected(end))],
    ])}" stroke="${color}" class="fit"/>${dots}`;
  }).join("");
  const share = (name: Group) => percent(groups[name].reached[1], groups[name].reached[0]);
  const b = (name: Group) => groups[name].fit.b.toFixed(2);
  const cell = (law: { b: number; error: number }) => `<td>${law.b.toFixed(2)} <span class="quiet">± ${law.error.toFixed(2)}</span></td>`;
  return `
    <section>
      <h2>Far below, large ones are a bigger share</h2>
      <p>With each step in magnitude, earthquakes become roughly ten times rarer. The slope of that rule is called b, and it is close to 1 in most of the world. Here it is ${b("shallow")} down to 70 km and ${b("intermediate")} from there to 300 km, but only ${b("deep")} below that. Of the deep earthquakes that reach magnitude 6, ${share("deep")} also reach 7. Near the surface it is ${share("shallow")}.</p>
      <figure>
        ${svg(
          frame,
          "Number of earthquakes of at least each magnitude, for three depth ranges, on a logarithmic scale. Each falls along a straight line, and the deep ones fall more slowly.",
          yAxis(frame, y, [1, 10, 100, 1000], number) + lines + xAxis(frame, x, [6, 7, 8, 9]),
        )}
        <figcaption>${GROUPS.map(({ label, color }) => `<span class="nowrap"><i class="key" style="background:${color}"></i> ${label}</span>`).join(" ")}<br>Earthquakes of at least each magnitude since 1990, with the fitted rule as a line. Only moment magnitudes, which the catalogue has for nearly every event from 5.5 up.</figcaption>
      </figure>
      ${table(
        "Values of b",
        `<table>
          <caption>The value of b with other choices</caption>
          <thead><tr><th scope="col">Counted</th>${GROUPS.map(({ label }) => `<th scope="col">${label}</th>`).join("")}</tr></thead>
          <tbody>${sensitivity
            .map(
              (row) =>
                `<tr><th scope="row">${row.scale === "moment" ? `Moment magnitude from ${row.mc.toFixed(1)}` : `Any scale from ${row.mc.toFixed(1)}`}</th>${GROUPS.map(({ name }) => cell(row[name])).join("")}</tr>`,
            )
            .join("")}</tbody>
        </table>`,
      )}
      <p class="note">The ± is only the statistical error. The rows differ by more than that, because the catalogue measures most small events on another scale than large ones. Those rows start in ${steadySince}. The deep value is the lowest in every row. The second decimal means little.</p>
    </section>`;
}

/** The number of events of at least this magnitude that a fitted size law expects. Bins are a tenth wide. */
export const expectedCount = (fit: { a: number; b: number }, mag: number) => 10 ** (fit.a - fit.b * (mag - 0.05));

/* ---------- Decay ---------- */

function decayChart(row: Sequence): string {
  const { k, c, p, end, times } = row.decay!;
  const frame: Frame = { width: 720, height: 300, top: 14, right: 44, bottom: 60, left: 66 };
  const edges = Array.from({ length: 11 }, (_, index) => 0.1 * 3650 ** (index / 10));
  const rates = edges.slice(1).map((until, index) => {
    const start = edges[index]!;
    return { at: Math.sqrt(start * until), used: until <= end + 0.1, rate: times.filter((time) => time >= start && time < until).length / (until - start) };
  });
  const seen = rates.filter((bin) => bin.rate > 0);
  const rate = (t: number) => k / (t + c) ** p;
  const top = 10 ** Math.ceil(Math.log10(Math.max(...seen.map((bin) => bin.rate), rate(0.1))));
  const bottom = 10 ** Math.floor(Math.log10(Math.min(...seen.map((bin) => bin.rate), rate(end))));
  const x = log([0.1, 365], [frame.left, frame.width - frame.right]);
  const y = log([bottom, top], [frame.height - frame.bottom, frame.top]);
  const ticks = Array.from({ length: Math.round(Math.log10(top / bottom)) + 1 }, (_, index) => bottom * 10 ** index);
  const curve = Array.from({ length: 60 }, (_, index) => 0.1 * (end / 0.1) ** (index / 59)).map((t): [number, number] => [x(t), y(rate(t))]);
  return svg(
    frame,
    `Aftershocks per day after the earthquake, falling from about ${number(Math.round(rate(0.1)))} a day in the first hours to ${Number(rate(end).toPrecision(1))} a day after ${Math.round(end)} days.`,
    yAxis(frame, y, ticks, (value) => (value < 1 ? String(Number(value.toPrecision(1))) : number(value))) +
      `<path d="${path(curve)}" class="fit" stroke="#17242b"/>` +
      seen
        .map(
          (bin) =>
            `<circle cx="${x(bin.at).toFixed(1)}" cy="${y(bin.rate).toFixed(1)}" r="5" fill="${colorOf("shallow")}" fill-opacity="${bin.used ? 1 : 0.35}"/>`,
        )
        .join("") +
      xAxis(frame, x, [0.1, 1, 10, 100, 365], (value) => (value === 0.1 ? "2 hours" : value === 1 ? "1 day" : String(value))) +
      `<text class="tick" x="${frame.width - frame.right}" y="${frame.height - 8}" text-anchor="end">days after the earthquake</text>`,
  );
}

const name = (row: Sequence) => `${row.time.slice(0, 4)}, magnitude ${row.mag.toFixed(1)}, ${escape(row.place.replace(/^\d{4} /, "").replace(/, Indonesia$/, ""))}`;

function decay({ sequences, steadyMagnitude }: Findings): { html: string; start: (root: HTMLElement) => void } {
  const fitted = sequences.filter((row) => row.decay).sort((a, b) => b.mag - a.mag);
  const values = fitted.map((row) => row.decay!.p);
  const html = `
    <section>
      <h2>Aftershocks fade by a rule from 1894</h2>
      <p>Fusakichi Omori noticed that aftershocks thin out in a steady way: ten times later there are about ten times fewer. The speed of the fall is called p, and in his rule it is 1. For the ${fitted.length} earthquakes in this list with enough aftershocks to measure it, p lies between ${Math.min(...values).toFixed(1)} and ${Math.max(...values).toFixed(1)}.</p>
      <label class="choose">Earthquake
        <select id="sequence">${fitted.map((row, index) => `<option value="${index}">${name(row)}</option>`).join("")}</select>
      </label>
      <figure>
        <div id="decay"></div>
        <figcaption>Aftershocks a day of magnitude ${steadyMagnitude} or more, with the fitted rule as a line. Both scales are logarithmic. The first two hours are left out, because small aftershocks are lost in the shaking of larger ones.</figcaption>
      </figure>
      <p id="decay-text" aria-live="polite"></p>
    </section>`;
  const start = (root: HTMLElement) => {
    const select = root.querySelector<HTMLSelectElement>("#sequence")!;
    const show = () => {
      const row = fitted[Number(select.value)]!;
      const fit = row.decay!;
      const stopped =
        fit.end < 365
          ? ` The line ends after ${Math.round(fit.end)} days, when a shock of nearly the same size brought aftershocks of its own. The pale dots after that are not used.`
          : "";
      root.querySelector("#decay")!.innerHTML = decayChart(row);
      root.querySelector("#decay-text")!.innerHTML =
        `${date(row.time)}: ${plural(row.aftershocks, "aftershock")} within ${row.radius} km in a year${row.largest ? `, the largest of magnitude ${row.largest.toFixed(1)}` : ""}. p&nbsp;=&nbsp;${fit.p.toFixed(2)}, and values from ${fit.low.toFixed(2)} to ${fit.high.toFixed(2)} fit the data nearly as well.${stopped} <a href="${eventPage(row.id)}">USGS page of this earthquake</a>`;
    };
    select.addEventListener("change", show);
    show();
  };
  return { html, start };
}

/* ---------- Cities ---------- */

function cityTable({ cities, cityRadius, cityMagnitude, years }: Findings): string {
  const span = Math.ceil(years);
  const strip = ({ name, history }: City) => {
    const x = (year: number) => 6 + (year / span) * 288;
    const marks = [0, 10, 20, 30].map((year) => `<line class="grid" x1="${x(year)}" x2="${x(year)}" y1="3" y2="33"/>`).join("");
    const dots = [...history]
      .sort((a, b) => b[1] - a[1])
      .map(([year, mag]) => `<circle cx="${x(year).toFixed(1)}" cy="18" r="${(2 * 1.75 ** (mag - 5)).toFixed(1)}"/>`)
      .join("");
    return `<svg class="history" viewBox="0 0 300 36" role="img" aria-label="${plural(history.length, "earthquake")} near ${name} since 1990">${marks}${dots}</svg>`;
  };
  const largest = (city: City) =>
    city.largest
      ? `<a href="${eventPage(city.largest.id)}">${city.largest.mag.toFixed(1)}</a> <span class="quiet">${date(city.largest.time)}, ${city.largest.distance} km</span>`
      : `<span class="quiet">None recorded</span>`;
  const years10 = [1990, 2000, 2010, 2020].map((year) => `<span style="left:${((6 + ((year - 1990) / span) * 288) / 300) * 100}%">${year}</span>`).join("");
  return `
    <section id="cities">
      <h2>What has been recorded near your city</h2>
      <p>Earthquakes of magnitude ${cityMagnitude} or more, less than 70 km deep and within ${cityRadius} km of the city centre. Each circle is one earthquake, larger for a larger magnitude. <strong>This is a record, not a forecast and not a measure of danger.</strong> A quiet line can simply be a short one: until the 7.5 of 2018, this list held nothing above 6.6 near Palu.</p>
      ${table(
        "Cities",
        `<table class="cities">
          <thead><tr><th scope="col">City</th><th scope="col" class="scale"><span class="hidden">Earthquakes since 1990</span><span class="scale-years" aria-hidden="true">${years10}</span></th><th scope="col">Count</th><th scope="col">Largest, and how far away</th></tr></thead>
          <tbody>${[...cities]
            .sort((a, b) => b.history.length - a.history.length || a.name.localeCompare(b.name))
            .map((city) => `<tr><th scope="row">${city.name}</th><td class="strip-cell">${strip(city)}</td><td>${city.history.length}</td><td>${largest(city)}</td></tr>`)
            .join("")}</tbody>
        </table>`,
      )}
      <p class="note">For safety information and official warnings, use <a href="https://www.bmkg.go.id">BMKG</a>, Indonesia's agency for meteorology, climatology and geophysics.</p>
    </section>`;
}

/* ---------- Method ---------- */

function method(findings: Findings): string {
  const { bounds, steadySince } = findings;
  return `
    <section id="method">
      <h2>Method and limits</h2>
      <dl>
        <dt>Data</dt>
        <dd>${number(findings.events)} earthquakes of magnitude 4 or more, from ${date(findings.first)} to ${date(findings.last)}, between ${bounds.west}° and ${bounds.east}° east and ${-bounds.south}° south and ${bounds.north}° north. The area includes parts of the neighbouring countries. The source is the <a href="https://earthquake.usgs.gov/earthquakes/search/">ANSS catalogue of the U.S. Geological Survey</a>. BMKG has more stations in Indonesia and records many smaller events that are not here.</dd>
        <dt>Assumed depths</dt>
        <dd>${percent(findings.assumedDepths, 1)} of the events lie at exactly 10, 33 or 35 km. Those are values that analysts fill in when the data cannot fix the depth. They show up as flat rows near the top of every slice, and they are not layers in the Earth.</dd>
        <dt>Completeness</dt>
        <dd>The most common magnitude plus 0.2, for each year (Woessner and Wiemer, 2005). It is ${Math.min(...findings.byYear.filter((row) => row.year < steadySince).map((row) => row.mc)).toFixed(1)} to ${Math.max(...findings.byYear.filter((row) => row.year < steadySince).map((row) => row.mc)).toFixed(1)} before ${steadySince} and ${Math.min(...findings.byYear.filter((row) => row.year >= steadySince).map((row) => row.mc)).toFixed(1)} to ${Math.max(...findings.byYear.filter((row) => row.year >= steadySince).map((row) => row.mc)).toFixed(1)} after that.</dd>
        <dt>Clusters</dt>
        <dd>The classic windows are those of Gardner and Knopoff (1974), with distances between the sources in three dimensions. The strict test is the nearest-neighbour distance of Zaliapin and Ben-Zion (2013). Its limit comes from copies of the catalogue with shuffled dates.</dd>
        <dt>Aftershocks</dt>
        <dd>Counted in a wider area than the map, so that no zone is cut off at its edge. The zone grows with the magnitude: ${Math.max(...findings.sequences.map((row) => row.radius))} km for the largest. A fit stops before a later shock within one magnitude of the first, and is shown only when the data settles p to within half a unit.</dd>
        <dt>Fits</dt>
        <dd>Maximum likelihood: Aki (1965) with Utsu's correction and the error of Shi and Bolt (1982) for b, and Ogata (1983) for the decay. Each method is tested on artificial catalogues where the right answer is known.</dd>
        <dt>What it cannot do</dt>
        <dd>It cannot predict earthquakes. Nobody can say when and where the next large one will come.</dd>
      </dl>
      <p>Coastlines: Natural Earth. Plate boundaries: Bird (2003), converted by <a href="https://github.com/fraxen/tectonicplates">Hugo Ahlenius</a>. The code, the data and the tests are on <a href="https://github.com/Ryannfirmansyah/getar">GitHub</a>. Made by <a href="https://github.com/Ryannfirmansyah">Ryan Firmansyah</a>, Makassar.</p>
    </section>`;
}

/** All sections as HTML. */
export const findingsHtml = (findings: Findings): string =>
  [network, clusters, depths, sizes, (all: Findings) => decay(all).html, cityTable, method].map((section) => section(findings)).join("");

export function showFindings(root: HTMLElement, findings: Findings): void {
  root.innerHTML = findingsHtml(findings);
  decay(findings).start(root);
}
