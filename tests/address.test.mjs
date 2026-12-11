import { test } from "node:test";
import assert from "node:assert/strict";
import { addressFromComponents, suggestionsFrom } from "../supabase/functions/_shared/address.mjs";

const c = (longText, shortText, ...types) => ({ longText, shortText, types });

test("turns Google address parts into our fields", () => {
  assert.deepEqual(
    addressFromComponents([
      c("1234", "1234", "street_number"),
      c("Northwest Meadow Lane", "NW Meadow Ln", "route"),
      c("2207", "2207", "subpremise"),
      c("Dacula", "Dacula", "locality", "political"),
      c("Gwinnett County", "Gwinnett County", "administrative_area_level_2"),
      c("Georgia", "GA", "administrative_area_level_1"),
      c("30019", "30019", "postal_code"),
    ]),
    { line1: "1234 NW Meadow Ln #2207", city: "Dacula", state: "GA", zip: "30019" },
  );
  assert.deepEqual(addressFromComponents(null), { line1: "", city: "", state: "", zip: "" });
});

test("falls back to sublocality when there is no locality", () => {
  const a = addressFromComponents([c("12", "12", "street_number"), c("Main Street", "Main St", "route"), c("Brooklyn", "Brooklyn", "sublocality_level_1"), c("New York", "NY", "administrative_area_level_1")]);
  assert.equal(a.city, "Brooklyn");
  assert.equal(a.line1, "12 Main St");
});

test("suggestions keep id, main and secondary text", () => {
  assert.deepEqual(
    suggestionsFrom({ suggestions: [{ placePrediction: { placeId: "abc", text: { text: "1 Oak Ln, Cary, NC, USA" }, structuredFormat: { mainText: { text: "1 Oak Ln" }, secondaryText: { text: "Cary, NC, USA" } } } }, { queryPrediction: {} }] }),
    [{ id: "abc", main: "1 Oak Ln", secondary: "Cary, NC" }],
  );
});

test("googleProblem names the Google Cloud fix", async () => {
  const { googleProblem } = await import("../supabase/functions/_shared/address.mjs");
  const disabled = googleProblem({ error: { code: 403, status: "PERMISSION_DENIED", message: "Places API (New) has not been used in project 1 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] } });
  assert.match(disabled.setup, /Turn on "Places API \(New\)"/);
  const referer = googleProblem({ error: { code: 403, message: "Requests from referer <empty> are blocked.", details: [{ reason: "API_KEY_HTTP_REFERRER_BLOCKED" }] } });
  assert.match(referer.setup, /application restriction to None/);
  const blocked = googleProblem({ error: { code: 403, message: "Requests to this API places.googleapis.com method google.maps.places.v1.Places.AutocompletePlaces are blocked.", details: [{ reason: "API_KEY_SERVICE_BLOCKED" }] } });
  assert.match(blocked.setup, /API restrictions/);
  const generic = googleProblem({ error: { code: 403, status: "PERMISSION_DENIED", message: "Permission denied on the service." } });
  assert.match(generic.setup, /Places API \(New\)/);
  assert.equal(googleProblem({ error: { code: 500, message: "Internal" } }).setup, "");
});
