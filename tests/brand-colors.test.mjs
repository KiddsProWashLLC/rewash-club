import test from "node:test";
import assert from "node:assert/strict";
import { accessibleBrand, brandCssVars, contrast, parseHex } from "../app/tenant-brand.ts";

const WHITE = [255, 255, 255];

test("light brand colors are darkened until white text passes AA", () => {
  for (const color of ["#0797b4", "#f5a623", "#ffeb3b", "#7fd1ff", "#ef4050", "#22c55e"]) {
    const result = accessibleBrand(color);
    assert.ok(contrast(parseHex(result), WHITE) >= 4.5, `${color} -> ${result}`);
  }
});

test("colors that already pass are kept exactly", () => {
  for (const color of ["#1e3a8a", "#0a7f98", "#7c3aed", "#000000"]) {
    assert.equal(accessibleBrand(color), color);
  }
});

test("bad or missing colors fall back to the platform default", () => {
  assert.equal(accessibleBrand("not-a-color"), accessibleBrand("#0797b4"));
  assert.equal(accessibleBrand(null), accessibleBrand("#0797b4"));
  assert.equal(parseHex("#abc").join(","), "170,187,204");
});

test("brandCssVars keeps the picked color and an accessible version", () => {
  const vars = brandCssVars({ primary_color: "#f5a623", accent_color: "#ef4050" });
  assert.equal(vars["--brand-raw"], "#f5a623");
  assert.notEqual(vars["--brand"], "#f5a623");
  assert.equal(vars["--brand-accent"], "#ef4050");
});
