import { test } from "node:test";
import assert from "node:assert/strict";
import {
  areaSquareFeet,
  lengthFeet,
  measure,
  measurementTotals,
  measurementValue,
  quantityFor,
  satellitePhotoUrl,
  streetPhotoUrl,
  placeQuery,
} from "../app/measure-math.ts";

// A 20 ft x 40 ft driveway near Nashville.
const LAT = 36.1627;
const FT = 1 / 3.280839895;
const R = 6371008.8;
const dLat = (ft) => ((ft * FT) / R) * (180 / Math.PI);
const dLng = (ft) => dLat(ft) / Math.cos((LAT * Math.PI) / 180);
const rect = (w, h) => [
  [LAT, -86.78],
  [LAT, -86.78 + dLng(w)],
  [LAT + dLat(h), -86.78 + dLng(w)],
  [LAT + dLat(h), -86.78],
];

test("area of a traced rectangle", () => {
  assert.ok(Math.abs(areaSquareFeet(rect(20, 40)) - 800) < 1);
  // Corner order doesn't matter.
  assert.ok(Math.abs(areaSquareFeet(rect(20, 40).reverse()) - 800) < 1);
  assert.equal(areaSquareFeet(rect(20, 40).slice(0, 2)), 0);
});

test("lengths and perimeters", () => {
  const r = rect(20, 40);
  assert.ok(Math.abs(lengthFeet(r.slice(0, 2)) - 20) < 0.1);
  assert.ok(Math.abs(lengthFeet(r, true) - 120) < 0.2);
  const m = measure("area", r);
  assert.ok(Math.abs(m.square_feet - 800) < 1);
  assert.ok(Math.abs(m.linear_feet - 120) < 0.2);
  const line = measure("line", r.slice(0, 3));
  assert.equal(line.square_feet, null);
  assert.ok(Math.abs(line.linear_feet - 60) < 0.2);
});

test("labels, totals and estimate quantities", () => {
  const drive = { kind: "area", square_feet: 812.4, linear_feet: 120 };
  const fence = { kind: "line", square_feet: null, linear_feet: 63.6 };
  assert.equal(measurementValue(drive), "812 sq ft");
  assert.equal(measurementValue({ kind: "area", square_feet: 1234.5, linear_feet: 0 }), "1,235 sq ft");
  assert.equal(measurementValue(fence), "64 ft");
  assert.deepEqual(measurementTotals([drive, fence, drive]), { squareFeet: 1624.8, linearFeet: 63.6 });
  assert.equal(quantityFor("sqft", drive), 812);
  assert.equal(quantityFor("sqft", fence), null);
  assert.equal(quantityFor("linear_ft", fence), 64);
  assert.equal(quantityFor("linear_ft", drive), 120);
  assert.equal(quantityFor("flat", drive), null);
});

test("photo links", () => {
  const home = { address_line1: "12 Oak St", city: "Franklin", state: "TN", postal_code: "37064" };
  assert.equal(streetPhotoUrl("", home), "");
  const street = streetPhotoUrl("KEY", home);
  assert.match(street, /streetview\?/);
  assert.match(street, /location=12\+Oak\+St%2C\+Franklin%2C\+TN\+37064/);
  assert.match(street, /return_error_code=true/);
  assert.equal(placeQuery({ ...home, latitude: 36.1, longitude: -86.7 }), "36.100000,-86.700000");
  assert.equal(placeQuery(home), "12 Oak St, Franklin, TN 37064");
  const plain = satellitePhotoUrl("KEY", home);
  assert.match(plain, /zoom=20/);
  const withShapes = satellitePhotoUrl("KEY", home, [{ kind: "area", path: rect(20, 40) }, { kind: "line", path: rect(20, 40).slice(0, 2) }]);
  assert.doesNotMatch(withShapes, /zoom=/);
  assert.equal((withShapes.match(/&path=/g) || []).length, 2);
});

import { measureTypesFrom, suggestionsFor, namesMatch, DEFAULT_MEASURE_TYPES, typesFor } from "../app/measure-math.ts";

test("company measurement list", () => {
  assert.equal(measureTypesFrom(null), DEFAULT_MEASURE_TYPES);
  assert.deepEqual(measureTypesFrom([{ name: " Pool deck ", kind: "area" }, { name: "pool deck", kind: "area" }, { name: "Wall", kind: "line", service_id: "s1" }, { name: "" }]), [
    { name: "Pool deck", kind: "area" },
    { name: "Wall", kind: "line", service_id: "s1" },
  ]);
  assert.deepEqual(measureTypesFrom([]), []);
  assert.ok(typesFor(DEFAULT_MEASURE_TYPES, "line").includes("Fence"));
  assert.ok(!typesFor(DEFAULT_MEASURE_TYPES, "area").includes("Fence"));
});

test("suggested prices from the price book", () => {
  const book = [
    { id: "a", name: "Driveway cleaning", unit: "sqft", base_price_cents: 25, minimum_cents: 15000 },
    { id: "b", name: "House soft wash", unit: "flat", base_price_cents: 42500 },
    { id: "c", name: "Gutter cleaning", unit: "linear_ft", base_price_cents: 150, minimum_cents: 0 },
    { id: "d", name: "Concrete sealing", unit: "sqft", base_price_cents: 60 },
  ];
  const drive = { label: "Driveway", kind: "area", square_feet: 1660, linear_feet: 175 };
  const s = suggestionsFor(drive, DEFAULT_MEASURE_TYPES, book);
  assert.equal(s.length, 1);
  assert.equal(s[0].service.id, "a");
  assert.equal(s[0].cents, 41500);
  // Minimum charge wins on a small area.
  const small = suggestionsFor({ ...drive, square_feet: 200 }, DEFAULT_MEASURE_TYPES, book)[0];
  assert.equal(small.cents, 15000);
  assert.equal(small.minimumApplied, true);
  // Plural/singular names match; lines use per-foot services.
  assert.ok(namesMatch("Gutters", "Gutter cleaning"));
  assert.equal(suggestionsFor({ label: "Gutters", kind: "line", square_feet: null, linear_feet: 120 }, DEFAULT_MEASURE_TYPES, book)[0].cents, 18000);
  // A flat-priced service never gets a suggestion.
  assert.deepEqual(suggestionsFor({ label: "House", kind: "area", square_feet: 2000, linear_feet: 0 }, DEFAULT_MEASURE_TYPES, book), []);
  // A linked service wins over name matching; "none" turns suggestions off.
  const types = [{ name: "Driveway", kind: "area", service_id: "d" }, { name: "Patio", kind: "area", service_id: "none" }];
  assert.equal(suggestionsFor(drive, types, book)[0].service.id, "d");
  assert.deepEqual(suggestionsFor({ ...drive, label: "Patio" }, types, book), []);
});

import { servicePricing, servicePriceText } from "../supabase/functions/_shared/sales-math.mjs";

test("one service with a flat price, a size price and a minimum", () => {
  const both = { id: "d", name: "Driveway cleaning", unit: "flat", base_price_cents: 30000, measured_price_cents: 25, measured_unit: "sqft", minimum_cents: 20000 };
  assert.deepEqual(servicePricing(both), { flatCents: 30000, flatUnit: "flat", rateCents: 25, rateUnit: "sqft", minimumCents: 20000 });
  assert.equal(servicePriceText(both), "$300.00 or $0.25 / sq ft");
  // Older rows: the rate lived in base_price_cents with unit sqft.
  assert.deepEqual(servicePricing({ unit: "sqft", base_price_cents: 25 }), { flatCents: 0, flatUnit: "flat", rateCents: 25, rateUnit: "sqft", minimumCents: 0 });
  assert.deepEqual(servicePricing({ unit: "each", base_price_cents: 800 }), { flatCents: 800, flatUnit: "each", rateCents: 0, rateUnit: null, minimumCents: 0 });
  assert.equal(servicePriceText({ unit: "flat", base_price_cents: 0 }), "");
  // Measured: size x rate (1,660 x $0.25 = $415), minimum still applies.
  const m = { label: "Driveway", kind: "area", square_feet: 1660 };
  assert.equal(suggestionsFor(m, [], [both])[0].cents, 41500);
  assert.equal(suggestionsFor({ ...m, square_feet: 400 }, [], [both])[0].cents, 20000);
  // Flat only: no size suggestion.
  assert.equal(suggestionsFor(m, [], [{ ...both, measured_price_cents: null, measured_unit: null }]).length, 0);
});
