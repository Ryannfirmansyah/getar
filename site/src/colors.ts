/** Depth runs from the red of what people feel to the violet of what only instruments notice. */
const STOPS: [depth: number, rgb: [number, number, number]][] = [
  [0, [205, 45, 38]],
  [35, [224, 98, 34]],
  [70, [214, 143, 30]],
  [150, [58, 147, 118]],
  [300, [36, 104, 171]],
  [660, [83, 40, 126]],
];

export function depthColor(depth: number): [number, number, number] {
  let [lowDepth, low] = STOPS[0]!;
  for (const [highDepth, high] of STOPS) {
    if (depth <= highDepth) {
      const t = highDepth === lowDepth ? 0 : (depth - lowDepth) / (highDepth - lowDepth);
      return low.map((value, channel) => Math.round(value + t * (high[channel]! - value))) as [number, number, number];
    }
    [lowDepth, low] = [highDepth, high];
  }
  return low;
}

export const css = (rgb: readonly number[], alpha = 1) => `rgb(${rgb.join(" ")} / ${alpha})`;
