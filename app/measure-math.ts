// Math and helpers for the satellite measuring tool. Pure (no React, no
// Google): areas and lengths are worked out here from the traced corners, so
// they're the same on every device and easy to test.

import { servicePricing } from "../supabase/functions/_shared/sales-math.mjs";
export type LatLng = [number, number];
export type MeasureKind = "area" | "line";
export type Measurement = {
  id: string;
  property_id: string;
  organization_id?: string;
  label: string;
  kind: MeasureKind;
  square_feet: number | null;
  linear_feet: number | null;
  path: LatLng[];
  notes?: string | null;
  created_at?: string;
};

const EARTH_RADIUS_M = 6371008.8;
const M_TO_FT = 3.280839895;
const SQM_TO_SQFT = M_TO_FT * M_TO_FT;

/** Corners as flat x/y meters around their middle. Plenty exact for a house lot. */
function toMeters(path: LatLng[]) {
  const lat0 = path.reduce((s, p) => s + p[0], 0) / path.length;
  const lng0 = path.reduce((s, p) => s + p[1], 0) / path.length;
  const rad = Math.PI / 180;
  const cos0 = Math.cos(lat0 * rad);
  return path.map(([lat, lng]) => [(lng - lng0) * rad * EARTH_RADIUS_M * cos0, (lat - lat0) * rad * EARTH_RADIUS_M]);
}

/** Distance between two points in feet. */
export function distanceFeet(a: LatLng, b: LatLng) {
  const [p, q] = toMeters([a, b]);
  return Math.hypot(p[0] - q[0], p[1] - q[1]) * M_TO_FT;
}

/** Length of a traced line in feet (closed adds the last side back to the start). */
export function lengthFeet(path: LatLng[], closed = false) {
  if (path.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < path.length; i++) total += distanceFeet(path[i - 1], path[i]);
  if (closed && path.length > 2) total += distanceFeet(path[path.length - 1], path[0]);
  return total;
}

/** Flat area inside the traced corners, in square feet. */
export function areaSquareFeet(path: LatLng[]) {
  if (path.length < 3) return 0;
  const pts = toMeters(path);
  let twice = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    twice += x1 * y2 - x2 * y1;
  }
  return (Math.abs(twice) / 2) * SQM_TO_SQFT;
}

/** The numbers saved for a shape. Rounded to a tenth like the database column. */
export function measure(kind: MeasureKind, path: LatLng[]) {
  const r = (n: number) => Math.round(n * 10) / 10;
  return kind === "area"
    ? { square_feet: r(areaSquareFeet(path)), linear_feet: r(lengthFeet(path, true)) }
    : { square_feet: null, linear_feet: r(lengthFeet(path)) };
}

const whole = (n: number) => Math.round(n).toLocaleString("en-US");

/** "812 sq ft" for areas, "64 ft" for lines. */
export function measurementValue(m: Pick<Measurement, "kind" | "square_feet" | "linear_feet">) {
  return m.kind === "area" ? `${whole(Number(m.square_feet) || 0)} sq ft` : `${whole(Number(m.linear_feet) || 0)} ft`;
}

/** Total of every area, and every line, for a quick summary. */
export function measurementTotals(list: Measurement[]) {
  return list.reduce(
    (t, m) => {
      if (m.kind === "area") t.squareFeet += Number(m.square_feet) || 0;
      else t.linearFeet += Number(m.linear_feet) || 0;
      return t;
    },
    { squareFeet: 0, linearFeet: 0 },
  );
}

/**
 * The quantity a price book line should get from a measurement. Per sq ft
 * lines take an area's square feet; per linear ft lines take a line's length
 * (or an area's outline, e.g. edging around a patio). Whole numbers.
 */
export function quantityFor(unit: string, m: Pick<Measurement, "kind" | "square_feet" | "linear_feet">) {
  if (unit === "sqft") return m.kind === "area" ? Math.round(Number(m.square_feet) || 0) : null;
  if (unit === "linear_ft") return Math.round(Number(m.linear_feet) || 0) || null;
  return null;
}

/** Names offered when a shape is finished. Areas first, then lines. */
export const AREA_NAMES = ["Driveway", "Sidewalk", "Patio", "Porch", "Pool deck", "Deck", "House", "Roof", "Fence"];
export const LINE_NAMES = ["Fence", "Gutters", "Curb", "Walkway", "Wall", "Edging"];

/** Shape colors, picked by position so each shape keeps its color. */
export const SHAPE_COLORS = ["#f97316", "#22d3ee", "#a3e635", "#f472b6", "#facc15", "#a78bfa", "#34d399", "#fb7185"];
export const colorFor = (index: number) => SHAPE_COLORS[index % SHAPE_COLORS.length];

/** One line of the address, for Google to find the house. */
export function propertyAddress(p: { address_line1?: string | null; city?: string | null; state?: string | null; postal_code?: string | null } | null | undefined) {
  if (!p?.address_line1) return "";
  return [p.address_line1, p.city, [p.state, p.postal_code].filter(Boolean).join(" ")].filter((x) => String(x || "").trim()).join(", ");
}

const hasPoint = (p: { latitude?: number | null; longitude?: number | null } | null | undefined) =>
  Number.isFinite(Number(p?.latitude)) && Number.isFinite(Number(p?.longitude)) && p?.latitude != null && p?.longitude != null;

/** Where to point Google: the saved spot, else the address. */
export function placeQuery(p: { latitude?: number | null; longitude?: number | null; address_line1?: string | null; city?: string | null; state?: string | null; postal_code?: string | null } | null | undefined) {
  if (hasPoint(p)) return `${Number(p!.latitude).toFixed(6)},${Number(p!.longitude).toFixed(6)}`;
  return propertyAddress(p);
}

/**
 * Street View photo of the house. Given the address, Google stands on the
 * nearest street and turns the camera toward the house. return_error_code
 * makes it fail (so we can fall back) when there's no street imagery.
 */
export function streetPhotoUrl(key: string, p: Parameters<typeof propertyAddress>[0], size = "640x400") {
  const address = propertyAddress(p);
  if (!key || !address) return "";
  const q = new URLSearchParams({ size, location: address, fov: "80", source: "outdoor", return_error_code: "true", key });
  return `https://maps.googleapis.com/maps/api/streetview?${q}`;
}

/** Satellite picture of the lot, with the saved shapes drawn on it. */
export function satellitePhotoUrl(key: string, p: Parameters<typeof placeQuery>[0], shapes: Measurement[] = [], size = "640x400") {
  const center = placeQuery(p);
  if (!key || (!center && !shapes.length)) return "";
  const q = new URLSearchParams({ size, scale: "2", maptype: "satellite", key });
  // With shapes Google fits them in view; without, zoom in on the house.
  if (!shapes.length) {
    q.set("center", center);
    q.set("zoom", "20");
  }
  const parts = [`https://maps.googleapis.com/maps/api/staticmap?${q}`];
  shapes.slice(0, 12).forEach((m, i) => {
    const color = colorFor(i).slice(1);
    const pts = (m.kind === "area" ? [...m.path, m.path[0]] : m.path).filter(Boolean);
    if (pts.length < 2) return;
    const style = m.kind === "area" ? `color:0x${color}ff|weight:3|fillcolor:0x${color}55` : `color:0x${color}ff|weight:4`;
    parts.push(`path=${encodeURIComponent(style + "|" + pts.map(([a, b]) => `${a.toFixed(6)},${b.toFixed(6)}`).join("|"))}`);
  });
  return parts.join("&");
}

/* ------------------------------------------------------------------ */
/* Company measurement list + suggested prices                         */
/* ------------------------------------------------------------------ */

/**
 * A kind of thing a company measures. service_id links a price book
 * service: "" = match by name automatically, "none" = never suggest a price.
 */
export type MeasureType = { name: string; kind: MeasureKind; service_id?: string };

export const DEFAULT_MEASURE_TYPES: MeasureType[] = [
  ...AREA_NAMES.filter((n) => n !== "Fence").map((name) => ({ name, kind: "area" as const })),
  ...LINE_NAMES.map((name) => ({ name, kind: "line" as const })),
];

/** The company's saved list, or the built-in one when they haven't saved any. */
export function measureTypesFrom(raw: unknown): MeasureType[] {
  if (!Array.isArray(raw)) return DEFAULT_MEASURE_TYPES;
  const seen = new Set<string>();
  const out: MeasureType[] = [];
  for (const x of raw as Array<{ name?: unknown; kind?: unknown; service_id?: unknown }>) {
    const name = String(x?.name || "").trim().slice(0, 60);
    const kind: MeasureKind = x?.kind === "line" ? "line" : "area";
    const key = `${kind}:${name.toLowerCase()}`;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, kind, ...(x?.service_id ? { service_id: String(x.service_id) } : {}) });
  }
  return out;
}

export const typesFor = (types: MeasureType[], kind: MeasureKind) => types.filter((t) => t.kind === kind).map((t) => t.name);

type PriceService = {
  id: string;
  name: string;
  unit?: string | null;
  base_price_cents?: number | null;
  minimum_cents?: number | null;
  measured_price_cents?: number | null;
  measured_unit?: string | null;
  active?: boolean | null;
};

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2);
const singular = (w: string) => (w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Does a service's name go with a measurement's name? ("Driveway" -> "Driveway cleaning", "Gutters" -> "Gutter cleaning") */
export function namesMatch(measureName: string, serviceName: string) {
  const m = words(measureName).map(singular);
  const s = new Set(words(serviceName).map(singular));
  return m.length > 0 && m.every((w) => s.has(w));
}

/** A service's per sq ft (or per linear ft) rate in cents, 0 when it has none for that unit. */
export function measuredRate(service: PriceService, unit: "sqft" | "linear_ft") {
  const p = servicePricing(service);
  return p.rateUnit === unit ? p.rateCents : 0;
}

export type Suggestion = { service: PriceService; quantity: number; cents: number; minimumApplied: boolean };

/**
 * Suggested prices for one measurement: price book services priced per sq ft
 * (areas) or per linear ft (lines), linked in the company's list or matched by
 * name. Services with only a flat price never get a suggestion; a service with
 * a flat price AND a rate does (measured jobs use the rate).
 */
export function suggestionsFor(m: Pick<Measurement, "label" | "kind" | "square_feet" | "linear_feet">, types: MeasureType[], catalog: PriceService[]): Suggestion[] {
  const unit = m.kind === "area" ? "sqft" : "linear_ft";
  const qty = quantityFor(unit, m);
  if (!qty) return [];
  const priced = catalog.filter((s) => s.active !== false && measuredRate(s, unit) > 0);
  const type = types.find((t) => t.kind === m.kind && t.name.toLowerCase() === String(m.label || "").trim().toLowerCase());
  let picked: PriceService[];
  if (type?.service_id === "none") picked = [];
  else if (type?.service_id) picked = priced.filter((s) => s.id === type.service_id);
  else picked = priced.filter((s) => namesMatch(m.label, s.name));
  return picked.map((service) => {
    const p = servicePricing(service);
    const raw = Math.round(qty * p.rateCents);
    const min = p.minimumCents;
    return { service, quantity: qty, cents: Math.max(raw, min), minimumApplied: min > raw };
  });
}
