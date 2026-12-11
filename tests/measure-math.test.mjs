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
