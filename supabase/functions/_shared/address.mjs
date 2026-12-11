// Turns a Google Places (New) address into the fields our forms use.
// Shared by the address-lookup edge function and its tests.

/** { line1, city, state, zip } from Places addressComponents ({ longText, shortText, types }). */
export function addressFromComponents(components) {
  const find = (type, short = false) => {
    const c = (components || []).find((x) => Array.isArray(x?.types) && x.types.includes(type));
    return c ? String((short ? c.shortText : c.longText) || c.longText || "").trim() : "";
  };
  const street = [find("street_number"), find("route", true) || find("route")].filter(Boolean).join(" ");
  const unit = find("subpremise");
  const line1 = [street || find("premise"), unit && (/^\d/.test(unit) ? `#${unit}` : unit)].filter(Boolean).join(" ");
  const city =
    find("locality") || find("postal_town") || find("sublocality_level_1") || find("sublocality") ||
    find("administrative_area_level_3") || find("neighborhood");
  return {
    line1,
    city,
    state: find("administrative_area_level_1", true),
    zip: find("postal_code"),
  };
}

/** Suggestions to show from a Places autocomplete response. */
export function suggestionsFrom(response) {
  return (response?.suggestions || [])
    .map((s) => s?.placePrediction)
    .filter((p) => p?.placeId)
    .slice(0, 5)
    .map((p) => ({
      id: p.placeId,
      main: p.structuredFormat?.mainText?.text || p.text?.text || "",
      secondary: (p.structuredFormat?.secondaryText?.text || "").replace(/, USA$/, ""),
    }));
}
