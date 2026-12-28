import { depthColor } from "./colors";
import type { Events } from "./data";

/**
 * Draws all earthquakes with WebGL. The positions go to the graphics card once; after that a change of
 * time, size or depth is only a few numbers, so 67,000 points can follow a slider without delay.
 */

export interface Filter {
  /** Days since 1990. */
  from: number;
  to: number;
  minMag: number;
  minDepth: number;
  maxDepth: number;
}

export interface View {
  /** Centre of the map in degrees. */
  lon: number;
  lat: number;
  /** Pixels per degree. */
  scale: number;
}

const VERTEX = `#version 300 es
layout(location = 0) in vec2 place;   // longitude, latitude
layout(location = 1) in vec3 event;   // depth, magnitude, days
layout(location = 2) in vec3 color;
uniform vec4 view;                    // centre, then half the width and height in degrees
uniform vec4 range;                   // from, to, smallest magnitude, pixels per CSS pixel
uniform vec2 depths;
uniform float zoom;
uniform float fresh;                  // days during which a new event is drawn larger, while playing
out vec4 fill;
out float radius;
void main() {
  bool shown = event.z >= range.x && event.z <= range.y && event.y >= range.z - 0.001
    && event.x >= depths.x && event.x < depths.y;
  if (!shown) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); gl_PointSize = 0.0; return; }
  float age = fresh > 0.0 ? clamp((range.y - event.z) / fresh, 0.0, 1.0) : 1.0;
  radius = 0.95 * pow(1.62, event.y - 4.0) * zoom * (1.0 + 1.6 * (1.0 - age)) * range.w;
  gl_PointSize = 2.0 * radius + 2.0;
  gl_Position = vec4((place - view.xy) / view.zw, 0.0, 1.0);
  // Small events are see-through, so that dense areas build up and large ones stay clear.
  fill = vec4(color, mix(0.5, 0.92, clamp((event.y - 4.5) / 2.0, 0.0, 1.0)));
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
in vec4 fill;
in float radius;
out vec4 result;
void main() {
  float away = length(gl_PointCoord - 0.5) * (2.0 * radius + 2.0);
  float edge = clamp(radius + 0.5 - away, 0.0, 1.0);
  // Large events get a light rim, which keeps them apart where they overlap.
  float rim = radius > 5.0 ? smoothstep(radius - 1.8, radius - 0.8, away) : 0.0;
  vec3 color = mix(fill.rgb, vec3(1.0), rim * 0.85);
  float alpha = fill.a * edge;
  result = vec4(color * alpha, alpha);
}`;

export class Points {
  private readonly gl: WebGL2RenderingContext;
  private uniform!: Record<"view" | "range" | "depths" | "zoom" | "fresh", WebGLUniformLocation | null>;

  /** `onRestore` is called when the picture has to be drawn again after the graphics card dropped it. */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly events: Events,
    onRestore: () => void,
  ) {
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, antialias: false });
    if (!gl) throw new Error("This browser cannot draw the map, because WebGL 2 is switched off or missing");
    this.gl = gl;
    this.prepare();
    // Phones take the graphics card away from pages in the background. Without preventDefault it never comes back.
    canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => {
      this.prepare();
      onRestore();
    });
  }

  private prepare(): void {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`The map could not start: ${gl.getProgramInfoLog(program)}`);
    gl.useProgram(program);
    const find = (name: string) => gl.getUniformLocation(program, name);
    this.uniform = { view: find("view"), range: find("range"), depths: find("depths"), zoom: find("zoom"), fresh: find("fresh") };
    this.upload();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private upload(): void {
    const { gl, events } = this;
    // Small ones first, so that large ones end up on top.
    const order = Uint32Array.from({ length: events.count }, (_, index) => index).sort((a, b) => events.mag[a]! - events.mag[b]!);
    const values = new Float32Array(events.count * 8);
    order.forEach((index, row) => {
      const depth = events.depth[index]!;
      const [r, g, b] = depthColor(depth);
      values.set([events.lon[index]!, events.lat[index]!, depth, events.mag[index]!, events.days[index]!, r / 255, g / 255, b / 255], row * 8);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, values, gl.STATIC_DRAW);
    for (const [location, size, offset] of [
      [0, 2, 0],
      [1, 3, 8],
      [2, 3, 20],
    ] as const) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 32, offset);
    }
  }

  draw(view: View, filter: Filter, fresh: number): void {
    const { gl, canvas, uniform } = this;
    const ratio = canvas.width / canvas.clientWidth;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform4f(uniform.view, view.lon, view.lat, canvas.clientWidth / 2 / view.scale, canvas.clientHeight / 2 / view.scale);
    gl.uniform4f(uniform.range, filter.from, filter.to, filter.minMag, ratio);
    gl.uniform2f(uniform.depths, filter.minDepth, filter.maxDepth);
    gl.uniform1f(uniform.zoom, pointZoom(view));
    gl.uniform1f(uniform.fresh, fresh);
    gl.drawArrays(gl.POINTS, 0, this.events.count);
  }
}

/** Points grow with the map, but more slowly, so that zooming in pulls them apart. */
export const pointZoom = (view: View) => Math.min(3, Math.max(0.62, (view.scale / 27) ** 0.45));
export const pointRadius = (mag: number, view: View) => 0.95 * 1.62 ** (mag - 4) * pointZoom(view);
export const passes = (events: Events, index: number, filter: Filter) =>
  events.days[index]! >= filter.from &&
  events.days[index]! <= filter.to &&
  events.mag[index]! >= filter.minMag - 0.001 &&
  events.depth[index]! >= filter.minDepth &&
  events.depth[index]! < filter.maxDepth;
