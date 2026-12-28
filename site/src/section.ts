import { css, depthColor } from "./colors";
import type { Events } from "./data";
import { lineLength, slicer, toVector, type Line } from "./geometry";
import { passes, type Filter } from "./points";

const MAX_DEPTH = 700;
const MARGIN = { top: 26, right: 16, bottom: 14, left: 54 };

export interface Slice {
  count: number;
  length: number;
  deepest: number;
}

/** The events in a strip of ground along a line, with their distance from its start in km. */
export function cut(
  events: Events,
  vectors: Float32Array,
  line: Line,
  halfWidth: number,
  filter: Filter,
): { index: number; along: number }[] {
  const length = lineLength(line);
  const locate = slicer(line);
  const inside: { index: number; along: number }[] = [];
  for (let index = 0; index < events.count; index++) {
    if (!passes(events, index, filter)) continue;
    const [along, aside] = locate(vectors[index * 3]!, vectors[index * 3 + 1]!, vectors[index * 3 + 2]!);
    if (along >= 0 && along <= length && Math.abs(aside) <= halfWidth) inside.push({ index, along });
  }
  return inside;
}

/** The position of each event as a unit vector. */
export function toVectors(events: Events): Float32Array {
  const vectors = new Float32Array(events.count * 3);
  for (let i = 0; i < events.count; i++) vectors.set(toVector({ lon: events.lon[i]!, lat: events.lat[i]! }), i * 3);
  return vectors;
}

/**
 * The Earth cut open along the line on the map. One kilometre down is drawn as long as one kilometre
 * across, so the slope of a sinking plate is its real slope.
 */
export class Section {
  private readonly canvas = document.createElement("canvas");
  /** Worked out once. */
  private readonly vectors: Float32Array;
  private drawn: { index: number; x: number; y: number; r: number }[] = [];
  private again: () => void = () => {};
  private picked: number | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly events: Events,
    onPick: (index: number | null) => void,
  ) {
    root.append(this.canvas);
    this.vectors = toVectors(events);
    new ResizeObserver(() => this.again()).observe(root);
    root.addEventListener("click", (event) => {
      const frame = this.canvas.getBoundingClientRect();
      const x = event.clientX - frame.left;
      const y = event.clientY - frame.top;
      const hit = this.drawn.findLast((point) => Math.hypot(point.x - x, point.y - y) <= point.r + 4);
      onPick(hit?.index ?? null);
    });
  }

  pick(index: number | null): void {
    this.picked = index;
    this.again();
  }

  update(line: Line, halfWidth: number, filter: Filter): Slice {
    const { events } = this;
    const length = lineLength(line);
    const inside = cut(events, this.vectors, line, halfWidth, filter);
    const deepest = inside.reduce((most, { index }) => Math.max(most, events.depth[index]!), 0);
    inside.sort((a, b) => events.mag[a.index]! - events.mag[b.index]!);
    this.again = () => this.draw(inside, length);
    this.draw(inside, length);
    return { count: inside.length, length, deepest };
  }

  private draw(inside: { index: number; along: number }[], length: number): void {
    const { root, canvas, events } = this;
    const width = root.clientWidth;
    if (width === 0) return;
    // Equal scales on both axes decide the height, within what fits on the page.
    const across = width - MARGIN.left - MARGIN.right;
    const roomBelow = Math.min(520, Math.max(210, window.innerHeight * 0.5));
    const scale = Math.min(across / length, roomBelow / MAX_DEPTH);
    const height = MAX_DEPTH * scale + MARGIN.top + MARGIN.bottom;
    const left = MARGIN.left + (across - length * scale) / 2;
    const right = left + length * scale;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.height = `${height}px`;
    const context = canvas.getContext("2d")!;
    context.scale(ratio, ratio);
    const y = (depth: number) => MARGIN.top + depth * scale;

    context.font = '400 13px "Atkinson Hyperlegible Next", sans-serif';
    context.fillStyle = "#4c5c64";
    context.strokeStyle = "#c9d3d8";
    context.lineWidth = 1;
    context.textBaseline = "middle";
    context.textAlign = "right";
    for (const depth of [0, 100, 200, 300, 400, 500, 600, 700]) {
      context.beginPath();
      context.moveTo(left, Math.round(y(depth)) + 0.5);
      context.lineTo(right, Math.round(y(depth)) + 0.5);
      context.stroke();
      if (scale * 100 > 18 || depth % 200 === 0) context.fillText(depth === 0 ? "0 km" : String(depth), left - 8, y(depth));
    }
    // The ground itself.
    context.fillStyle = "#17242b";
    context.fillRect(left, y(0) - 1, right - left, 2);
    context.font = '600 14px "Atkinson Hyperlegible Next", sans-serif';
    context.textAlign = "left";
    context.fillText("A", left, 11);
    context.textAlign = "right";
    context.fillText("B", right, 11);
    context.font = '400 13px "Atkinson Hyperlegible Next", sans-serif';
    context.fillStyle = "#4c5c64";
    context.textAlign = "center";
    context.fillText(`${Math.round(length).toLocaleString("en")} km`, (left + right) / 2, 11);

    this.drawn = inside.map(({ index, along }) => ({
      index,
      x: left + along * scale,
      y: y(events.depth[index]!),
      r: 1.5 * 1.5 ** (events.mag[index]! - 4),
    }));
    for (const { index, x, y: top, r } of this.drawn) {
      const mag = events.mag[index]!;
      context.beginPath();
      context.arc(x, top, r, 0, 2 * Math.PI);
      context.fillStyle = css(depthColor(events.depth[index]!), mag < 5 ? 0.6 : 0.9);
      context.fill();
      if (r > 4.5) {
        context.strokeStyle = "rgb(255 255 255 / 0.9)";
        context.stroke();
      }
    }
    const picked = this.drawn.find((point) => point.index === this.picked);
    if (picked) {
      context.beginPath();
      context.arc(picked.x, picked.y, picked.r + 5, 0, 2 * Math.PI);
      context.strokeStyle = "#17242b";
      context.lineWidth = 2.5;
      context.stroke();
    }
  }
}
