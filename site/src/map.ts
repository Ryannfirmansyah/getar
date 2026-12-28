import basemap from "./basemap.json";
import type { Bounds, City, Events } from "./data";
import { strip, type Line, type Point } from "./geometry";
import { passes, pointRadius, Points, type Filter, type View } from "./points";

const SEA = "#dfe8ec";
const LAND = "#fbfbf8";
const COAST = "#93a3aa";
const PLATE = "#7c8b93";
const INK = "#17242b";

interface Options {
  root: HTMLElement;
  events: Events;
  bounds: Bounds;
  cities: City[];
  line: Line;
  onLine: (line: Line) => void;
  onPick: (index: number | null) => void;
}

/** The map: land underneath, earthquakes in the middle, labels and the slicing line on top. */
export class QuakeMap {
  private readonly ground = document.createElement("canvas");
  private readonly quakes = document.createElement("canvas");
  private readonly top = document.createElement("canvas");
  private readonly handles: Record<keyof Line, HTMLButtonElement>;
  private readonly points: Points;
  private readonly land = new Path2D();
  private readonly plates = new Path2D();
  private view: View;
  private fit = 1;
  private frame = 0;
  private drawnPlace = "";
  private topChanged = true;
  private filter: Filter;
  private fresh = 0;
  private halfWidth = 50;
  private picked: number | null = null;

  constructor(private readonly options: Options) {
    const { root, events, bounds } = options;
    this.filter = { from: 0, to: Infinity, minMag: 4, minDepth: 0, maxDepth: 1000 };
    this.view = { lon: (bounds.west + bounds.east) / 2, lat: (bounds.south + bounds.north) / 2, scale: 1 };
    for (const canvas of [this.ground, this.quakes, this.top]) root.append(canvas);
    this.points = new Points(this.quakes, events, () => this.draw());
    for (const [path, shapes, close] of [
      [this.land, basemap.land, true],
      [this.plates, basemap.plates, false],
    ] as const) {
      for (const shape of shapes) {
        for (let i = 0; i < shape.length; i += 2) path[i === 0 ? "moveTo" : "lineTo"](shape[i]! / 100, -shape[i + 1]! / 100);
        if (close) path.closePath();
      }
    }
    this.handles = { from: this.handle("from", "Start of the slice"), to: this.handle("to", "End of the slice") };
    // A narrow screen shows only a part of the map, so it opens where the slice is.
    if (root.clientWidth < 700) this.view.lon = (options.line.from.lon + options.line.to.lon) / 2;
    this.listen();
    new ResizeObserver(() => this.resize()).observe(root);
    this.resize();
  }

  /* ---------- What the page can change ---------- */

  update(filter: Filter, fresh = 0): void {
    this.filter = filter;
    this.fresh = fresh;
    this.draw();
  }

  setLine(line: Line, halfWidth: number): void {
    this.options.line = line;
    this.halfWidth = halfWidth;
    this.topChanged = true;
    this.draw();
  }

  pick(index: number | null): void {
    this.picked = index;
    this.topChanged = true;
    this.draw();
  }

  zoomBy(factor: number, at?: { x: number; y: number }): void {
    const { clientWidth: width, clientHeight: height } = this.options.root;
    const x = at?.x ?? width / 2;
    const y = at?.y ?? height / 2;
    const before = this.toMap(x, y);
    this.view.scale = Math.min(this.fit * 24, Math.max(this.fit, this.view.scale * factor));
    const after = this.toMap(x, y);
    this.view.lon += before.lon - after.lon;
    this.view.lat += before.lat - after.lat;
    this.draw();
  }

  /** Brings a line into view with some room around it. */
  show(line: Line): void {
    const { clientWidth: width, clientHeight: height } = this.options.root;
    const span = (a: number, b: number) => Math.abs(a - b) + 3;
    const wanted = Math.min(width / span(line.from.lon, line.to.lon), height / span(line.from.lat, line.to.lat));
    this.view = {
      lon: (line.from.lon + line.to.lon) / 2,
      lat: (line.from.lat + line.to.lat) / 2,
      scale: Math.max(this.fit, Math.min(this.fit * 3, wanted)),
    };
    this.draw();
  }

  /* ---------- Drawing ---------- */

  private resize(): void {
    const { root, bounds } = this.options;
    const { clientWidth: width, clientHeight: height } = root;
    if (width === 0 || height === 0) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    for (const canvas of [this.ground, this.quakes, this.top]) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    // Setting the size of a canvas also clears it.
    this.drawnPlace = "";
    const zoom = this.view.scale / this.fit;
    // The area always fills the frame, so on a tall phone screen the map starts closer in.
    this.fit = Math.max(width / (bounds.east - bounds.west), height / (bounds.north - bounds.south));
    this.view.scale = this.fit * Math.max(1, zoom);
    this.draw();
  }

  private draw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.keepInside();
      const { lon, lat, scale } = this.view;
      const place = [lon, lat, scale, this.ground.width, this.ground.height].join();
      // Coastlines are slow to draw, so they are only drawn again when the map has moved.
      if (place !== this.drawnPlace) this.drawGround();
      if (place !== this.drawnPlace || this.topChanged) this.drawTop();
      this.drawnPlace = place;
      this.topChanged = false;
      this.points.draw(this.view, this.filter, this.fresh);
    });
  }

  private keepInside(): void {
    const { root, bounds } = this.options;
    const halfWidth = root.clientWidth / 2 / this.view.scale;
    const halfHeight = root.clientHeight / 2 / this.view.scale;
    this.view.lon = Math.min(bounds.east - halfWidth, Math.max(bounds.west + halfWidth, this.view.lon));
    this.view.lat = Math.min(bounds.north - halfHeight, Math.max(bounds.south + halfHeight, this.view.lat));
  }

  /** Moves the map just enough to bring a place back into view. */
  private reveal(point: Point): void {
    const { clientWidth, clientHeight } = this.options.root;
    const room = 40;
    const { x, y } = this.toScreen(point);
    this.view.lon += (Math.min(0, x - room) + Math.max(0, x - clientWidth + room)) / this.view.scale;
    this.view.lat -= (Math.min(0, y - room) + Math.max(0, y - clientHeight + room)) / this.view.scale;
    this.draw();
  }

  private toScreen(point: Point): { x: number; y: number } {
    const { clientWidth, clientHeight } = this.options.root;
    return {
      x: clientWidth / 2 + (point.lon - this.view.lon) * this.view.scale,
      y: clientHeight / 2 - (point.lat - this.view.lat) * this.view.scale,
    };
  }

  private toMap(x: number, y: number): Point {
    const { clientWidth, clientHeight } = this.options.root;
    return {
      lon: this.view.lon + (x - clientWidth / 2) / this.view.scale,
      lat: this.view.lat - (y - clientHeight / 2) / this.view.scale,
    };
  }

  private drawGround(): void {
    const context = this.ground.getContext("2d")!;
    const ratio = this.ground.width / this.options.root.clientWidth;
    const { lon, lat, scale } = this.view;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = SEA;
    context.fillRect(0, 0, this.ground.width, this.ground.height);
    const size = scale * ratio;
    context.setTransform(size, 0, 0, size, this.ground.width / 2 - lon * size, this.ground.height / 2 + lat * size);
    context.fillStyle = LAND;
    context.strokeStyle = COAST;
    context.lineWidth = 0.7 / scale;
    context.fill(this.land);
    context.stroke(this.land);
    context.strokeStyle = PLATE;
    context.lineWidth = 1.2 / scale;
    context.setLineDash([5 / scale, 4 / scale]);
    context.stroke(this.plates);
    context.setLineDash([]);
  }

  private drawTop(): void {
    const { root, line, cities, events } = this.options;
    const context = this.top.getContext("2d")!;
    const ratio = this.top.width / root.clientWidth;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, root.clientWidth, root.clientHeight);

    // The strip of ground that ends up in the slice.
    context.beginPath();
    strip(line, this.halfWidth).forEach((corner, index) => {
      const { x, y } = this.toScreen(corner);
      context[index === 0 ? "moveTo" : "lineTo"](x, y);
    });
    context.closePath();
    context.fillStyle = "rgb(23 36 43 / 0.1)";
    context.strokeStyle = "rgb(23 36 43 / 0.55)";
    context.lineWidth = 1;
    context.fill();
    context.stroke();
    const from = this.toScreen(line.from);
    const to = this.toScreen(line.to);
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.strokeStyle = INK;
    context.lineWidth = 2;
    context.stroke();
    for (const [name, place] of [
      ["from", from],
      ["to", to],
    ] as const) {
      const { style } = this.handles[name];
      style.translate = `${place.x}px ${place.y}px`;
      style.visibility = place.x < -8 || place.y < -8 || place.x > root.clientWidth + 8 || place.y > root.clientHeight + 8 ? "hidden" : "";
    }

    context.font = '500 13px "Atkinson Hyperlegible Next", sans-serif';
    context.textBaseline = "middle";
    context.lineJoin = "round";
    const taken: { x: number; y: number; width: number }[] = [];
    for (const city of cities) {
      const { x, y } = this.toScreen(city);
      if (x < 4 || y < 10 || x > root.clientWidth - 4 || y > root.clientHeight - 10) continue;
      const width = context.measureText(city.name).width + 10;
      const left = x + width > root.clientWidth ? x - width - 2 : x + 7;
      if (taken.some((other) => Math.abs(other.y - y) < 16 && left < other.x + other.width && other.x < left + width)) continue;
      taken.push({ x: left, y, width });
      context.strokeStyle = "rgb(251 251 248 / 0.9)";
      context.lineWidth = 3.5;
      context.strokeText(city.name, left, y);
      context.fillStyle = INK;
      context.fillText(city.name, left, y);
      context.fillRect(x - 2.5, y - 2.5, 5, 5);
    }

    if (document.activeElement === root && root.matches(":focus-visible")) {
      // Shows where Enter looks.
      const x = Math.round(root.clientWidth / 2);
      const y = Math.round(root.clientHeight / 2);
      for (const [color, thickness] of [
        ["#fff", 5],
        [INK, 2],
      ] as const) {
        context.beginPath();
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          context.moveTo(x + dx * 14, y + dy * 14);
          context.lineTo(x + dx * 28, y + dy * 28);
        }
        context.strokeStyle = color;
        context.lineWidth = thickness;
        context.stroke();
      }
    }

    if (this.picked !== null) {
      const { x, y } = this.toScreen({ lon: events.lon[this.picked]!, lat: events.lat[this.picked]! });
      const radius = pointRadius(events.mag[this.picked]!, this.view) + 5;
      for (const [color, thickness] of [
        ["#fff", 5],
        [INK, 2.5],
      ] as const) {
        context.beginPath();
        context.arc(x, y, radius, 0, 2 * Math.PI);
        context.strokeStyle = color;
        context.lineWidth = thickness;
        context.stroke();
      }
    }
  }

  /* ---------- Pointing, dragging and keys ---------- */

  private handle(end: keyof Line, label: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "handle";
    button.textContent = end === "from" ? "A" : "B";
    button.setAttribute("aria-label", `${label}. Use the arrow keys to move it`);
    const move = (point: Point) => {
      const { bounds, line, onLine } = this.options;
      const next = {
        ...line,
        [end]: {
          lon: Math.min(bounds.east, Math.max(bounds.west, point.lon)),
          lat: Math.min(bounds.north, Math.max(bounds.south, point.lat)),
        },
      };
      // A slice needs two different ends.
      if (Math.hypot(next.from.lon - next.to.lon, next.from.lat - next.to.lat) > 0.5) onLine(next);
    };
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      button.focus();
      button.setPointerCapture(event.pointerId);
    });
    button.addEventListener("pointermove", (event) => {
      if (!button.hasPointerCapture(event.pointerId)) return;
      const frame = this.options.root.getBoundingClientRect();
      move(this.toMap(event.clientX - frame.left, event.clientY - frame.top));
    });
    button.addEventListener("keydown", (event) => {
      const step = event.shiftKey ? 1 : 0.2;
      const shift = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
      if (!shift) return;
      event.preventDefault();
      const point = this.options.line[end];
      move({ lon: point.lon + shift[0]!, lat: point.lat + shift[1]! });
      // A handle outside the map cannot keep the focus.
      this.reveal(this.options.line[end]);
    });
    this.options.root.append(button);
    return button;
  }

  private listen(): void {
    const { root } = this.options;
    const pointers = new Map<number, { x: number; y: number }>();
    let travelled = 0;
    const local = (event: PointerEvent | WheelEvent | MouseEvent) => {
      const frame = root.getBoundingClientRect();
      return { x: event.clientX - frame.left, y: event.clientY - frame.top };
    };

    root.addEventListener("pointerdown", (event) => {
      if ((event.target as Element).closest("button")) return;
      pointers.set(event.pointerId, local(event));
      root.setPointerCapture(event.pointerId);
      travelled = 0;
    });
    root.addEventListener("pointermove", (event) => {
      const last = pointers.get(event.pointerId);
      const now = local(event);
      if (!last) {
        if (event.pointerType === "mouse") root.style.cursor = this.nearest(now) === null ? "" : "pointer";
        return;
      }
      const others = [...pointers].filter(([id]) => id !== event.pointerId).map(([, place]) => place);
      const other = others[0];
      if (other) {
        const spread = (a: typeof now) => Math.hypot(a.x - other.x, a.y - other.y);
        this.zoomBy(spread(now) / Math.max(1, spread(last)), { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 });
      }
      const share = pointers.size;
      this.view.lon -= (now.x - last.x) / this.view.scale / share;
      this.view.lat += (now.y - last.y) / this.view.scale / share;
      travelled += Math.hypot(now.x - last.x, now.y - last.y);
      pointers.set(event.pointerId, now);
      this.draw();
    });
    const release = (event: PointerEvent) => {
      const tapped = pointers.delete(event.pointerId) && event.type === "pointerup" && travelled < 5;
      if (tapped) this.options.onPick(this.nearest(local(event), event.pointerType === "mouse" ? 4 : 14));
    };
    root.addEventListener("pointerup", release);
    root.addEventListener("pointercancel", release);
    root.addEventListener("keydown", (event) => {
      if (event.target !== root || event.ctrlKey || event.metaKey || event.altKey) return;
      const step = 60 / this.view.scale;
      const shift = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
      if (shift) {
        this.view.lon += shift[0]!;
        this.view.lat += shift[1]!;
        this.draw();
      } else if (event.key === "+" || event.key === "=") this.zoomBy(1.6);
      else if (event.key === "-") this.zoomBy(1 / 1.6);
      else if (event.key === "Enter") this.options.onPick(this.nearest({ x: root.clientWidth / 2, y: root.clientHeight / 2 }, 24));
      else return;
      event.preventDefault();
    });
    for (const type of ["focus", "blur"]) root.addEventListener(type, () => ((this.topChanged = true), this.draw()));
    root.addEventListener("dblclick", (event) => {
      if (!(event.target as Element).closest("button")) this.zoomBy(2, local(event));
    });
    root.addEventListener(
      "wheel",
      (event) => {
        // The wheel alone scrolls the page. With Ctrl, or a pinch on a touchpad, it zooms the map.
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        this.zoomBy(Math.exp(-event.deltaY * 0.006), local(event));
      },
      { passive: false },
    );
  }

  /** The earthquake under this place on the screen; the largest one if several overlap. */
  private nearest(at: { x: number; y: number }, slack = 3): number | null {
    const { events } = this.options;
    const { lon, lat } = this.toMap(at.x, at.y);
    const reach = (pointRadius(9.1, this.view) + slack) / this.view.scale;
    let best: number | null = null;
    for (let index = 0; index < events.count; index++) {
      const dx = events.lon[index]! - lon;
      const dy = events.lat[index]! - lat;
      if (Math.abs(dx) > reach || Math.abs(dy) > reach || !passes(events, index, this.filter)) continue;
      if (Math.hypot(dx, dy) * this.view.scale > pointRadius(events.mag[index]!, this.view) + slack) continue;
      if (best === null || events.mag[index]! >= events.mag[best]!) best = index;
    }
    return best;
  }
}
