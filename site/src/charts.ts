/** Small helpers for SVG charts written as text. */

export interface Scale {
  (value: number): number;
}

export const linear =
  ([low, high]: [number, number], [from, to]: [number, number]): Scale =>
  (value) =>
    from + ((value - low) / (high - low)) * (to - from);

export const log = ([low, high]: [number, number], range: [number, number]): Scale => {
  const inner = linear([Math.log10(low), Math.log10(high)], range);
  return (value) => inner(Math.log10(value));
};

export const path = (points: [number, number][]) => points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

export interface Frame {
  width: number;
  height: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const svg = (frame: Frame, label: string, body: string) =>
  `<svg viewBox="0 0 ${frame.width} ${frame.height}" role="img" aria-label="${label}">${body}</svg>`;

export const yAxis = (frame: Frame, y: Scale, ticks: number[], format: (value: number) => string = String) =>
  ticks
    .map((tick) => {
      const at = y(tick).toFixed(1);
      return `<line class="grid" x1="${frame.left}" x2="${frame.width - frame.right}" y1="${at}" y2="${at}"/><text class="tick" x="${frame.left - 8}" y="${at}" dy="0.35em" text-anchor="end">${format(tick)}</text>`;
    })
    .join("");

export const xAxis = (frame: Frame, x: Scale, ticks: number[], format: (value: number) => string = String) =>
  ticks
    .map((tick) => `<text class="tick" x="${x(tick).toFixed(1)}" y="${frame.height - frame.bottom + 24}" text-anchor="middle">${format(tick)}</text>`)
    .join("");
