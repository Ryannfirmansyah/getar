/** Reads the files written by `getar analyze`. */

export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface Law {
  b: number;
  error: number;
  a: number;
  mc: number;
  count: number;
}

export type Group = "shallow" | "intermediate" | "deep";

export interface Sequence {
  id: string;
  time: string;
  place: string;
  mag: number;
  depth: number;
  radius: number;
  aftershocks: number;
  largest: number | null;
  /** `end` is the day the fit stops: a year, or earlier when a shock of nearly the same size came. */
  decay?: { k: number; c: number; p: number; low: number; high: number; end: number; times: number[] };
}

export interface City {
  name: string;
  lon: number;
  lat: number;
  /** Years since 1990 and magnitude of each event. */
  history: [year: number, mag: number][];
  largest: { id: string; mag: number; time: string; distance: number } | null;
}

export interface Findings {
  bounds: Bounds;
  events: number;
  first: string;
  last: string;
  years: number;
  steadyMagnitude: number;
  steadySince: number;
  assumedDepths: number;
  depths: Record<Group, number>;
  /** `m5` counts magnitudes 5.0 to 5.4, `m55` everything larger. */
  byYear: { year: number; all: number; m5: number; m55: number; mc: number }[];
  sizes: {
    magnitudes: number[];
    /** `reached` is the number of events that reached magnitude 6 and 7. */
    groups: Record<Group, { cumulative: number[]; fit: Law; reached: [number, number] }>;
    sensitivity: ({ scale: "moment" | "mixed"; mc: number } & Record<Group, Law>)[];
  };
  clusters: {
    inWindows: number;
    inWindowsShuffled: number;
    triggered: number;
    falseShare: number;
    tests: { magnitude: number; before: Spread; after: Spread }[];
  };
  sequences: Sequence[];
  aftershocksByDepth: Record<"shallow" | "deep", { events: number; median: number; none: number; counts: number[] }>;
  cities: City[];
  cityRadius: number;
  cityMagnitude: number;
}

interface Spread {
  events: number;
  dispersion: number;
  p: number;
}

/** The catalogue as columns, ordered by time. */
export interface Events {
  count: number;
  /** Days since 1 January 1990, UTC. */
  days: Float32Array;
  lon: Float32Array;
  lat: Float32Array;
  /** Kilometres below the surface. */
  depth: Float32Array;
  mag: Float32Array;
}

export const EPOCH = Date.UTC(1990, 0, 1);
export const DAY_MS = 86_400_000;

/** Undoes `pack` in export.py. */
export function unpack(buffer: ArrayBuffer, bounds: Bounds): Events {
  const count = buffer.byteLength / 11;
  if (!Number.isInteger(count)) throw new Error("The earthquake file is incomplete");
  const lon = new Uint16Array(buffer, count * 4, count);
  const lat = new Uint16Array(buffer, count * 6, count);
  const depth = new Uint16Array(buffer, count * 8, count);
  const mag = new Uint8Array(buffer, count * 10, count);
  return {
    count,
    days: new Float32Array(buffer, 0, count),
    lon: Float32Array.from(lon, (value) => bounds.west + value / 100),
    lat: Float32Array.from(lat, (value) => bounds.south + value / 100),
    depth: Float32Array.from(depth, (value) => value / 10),
    mag: Float32Array.from(mag, (value) => value / 10),
  };
}

async function read(file: string): Promise<Response> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/${file}`);
  if (!response.ok) throw new Error(`Could not load ${file} (${response.status})`);
  return response;
}

export async function loadData(): Promise<{ findings: Findings; events: Events }> {
  const [findings, buffer] = await Promise.all([
    read("findings.json").then((response) => response.json() as Promise<Findings>),
    read("events.bin").then((response) => response.arrayBuffer()),
  ]);
  return { findings, events: unpack(buffer, findings.bounds) };
}

let details: Promise<string[]> | undefined;

/** Name and place of one earthquake. The file is large, so it is fetched the first time someone asks. */
export async function loadDetail(index: number): Promise<{ id: string; place: string }> {
  details ??= read("details.txt").then(async (response) => (await response.text()).split("\n"));
  // A failed download is forgotten, so that the next click tries again.
  details.catch(() => (details = undefined));
  const [id = "", place = ""] = (await details)[index]?.split("\t") ?? [];
  return { id, place };
}

export const eventPage = (id: string) => `https://earthquake.usgs.gov/earthquakes/eventpage/${encodeURIComponent(id)}`;
