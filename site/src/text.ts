import { DAY_MS, EPOCH } from "./data";

const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const numberFormat = new Intl.NumberFormat("en");

export const number = (value: number) => numberFormat.format(value);
export const percent = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;
export const date = (iso: string) => dayFormat.format(new Date(iso));
export const dayDate = (days: number) => dayFormat.format(EPOCH + days * DAY_MS);
export const month = (days: number) => monthFormat.format(EPOCH + days * DAY_MS);
export const plural = (count: number, one: string, many = `${one}s`) => `${number(count)} ${count === 1 ? one : many}`;
export const depthText = (depth: number) => (depth < 1 ? "near the surface" : `${Math.round(depth)} km deep`);

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Place names come from an outside service, so they are never trusted as HTML. */
export const escape = (text: string) => text.replace(/[&<>"']/g, (character) => ENTITIES[character]!);
