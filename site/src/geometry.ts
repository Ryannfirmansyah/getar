/** Geometry on a sphere, for slicing the Earth along a line between two points. */

export const EARTH_RADIUS_KM = 6371;
const RAD = Math.PI / 180;

export interface Point {
  lon: number;
  lat: number;
}

export interface Line {
  from: Point;
  to: Point;
}

type Vector = [number, number, number];

export function toVector({ lon, lat }: Point): Vector {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vector): Vector => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};

export const lineLength = ({ from, to }: Line) => {
  const a = toVector(from);
  const b = toVector(to);
  return Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)) * EARTH_RADIUS_KM;
};

/**
 * Prepares a slice. The function it returns gives, for a unit vector, the distance along the line and
 * the distance to the side of it, both in km at the surface.
 */
export function slicer(line: Line): (x: number, y: number, z: number) => [along: number, aside: number] {
  const start = toVector(line.from);
  const pole = unit(cross(start, toVector(line.to)));
  const ahead = cross(pole, start);
  return (x, y, z) => {
    const p: Vector = [x, y, z];
    return [Math.atan2(dot(p, ahead), dot(p, start)) * EARTH_RADIUS_KM, Math.asin(dot(p, pole)) * EARTH_RADIUS_KM];
  };
}

/** The four corners of the strip of ground that a slice looks at. */
export function strip(line: Line, halfWidth: number): Point[] {
  const start = toVector(line.from);
  const end = toVector(line.to);
  const pole = unit(cross(start, end));
  const angle = halfWidth / EARTH_RADIUS_KM;
  const shift = (v: Vector, side: number): Point => {
    const w = v.map((value, axis) => value * Math.cos(angle) + side * pole[axis]! * Math.sin(angle)) as Vector;
    return { lon: Math.atan2(w[1], w[0]) / RAD, lat: Math.asin(w[2]) / RAD };
  };
  return [shift(start, 1), shift(end, 1), shift(end, -1), shift(start, -1)];
}
