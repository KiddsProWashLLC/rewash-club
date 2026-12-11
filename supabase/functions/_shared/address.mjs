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

/**
 * What went wrong when Google refuses a Places call, in words an owner can act
 * on in Google Cloud. { message, setup } where setup is the fix, or "" when
 * it isn't a key/setup problem.
 */
export function googleProblem(response) {
  const err = response?.error || {};
  const reasons = (err.details || []).map((d) => String(d?.reason || "")).filter(Boolean);
  const message = String(err.message || "Address lookup failed.");
  const text = `${reasons.join(" ")} ${err.status || ""} ${message}`;
  let setup = "";
  if (/SERVICE_DISABLED|has not been used|is disabled/i.test(text))
    setup = "Turn on \"Places API (New)\" in Google Cloud (APIs & Services > Library) for the project that owns the address key.";
  else if (/API_KEY_SERVICE_BLOCKED|are blocked/i.test(text) && !/referer|referrer|IP address/i.test(text))
    setup = "The address key is limited to other APIs. In Google Cloud > Credentials, edit the key and add \"Places API (New)\" under API restrictions.";
  else if (/REFERRER|referer|referrer/i.test(text))
    setup = "The address key only works from websites, but it's used by the server. In Google Cloud > Credentials, set the key's application restriction to None (keep the API restriction to Places API (New)).";
  else if (/IP_ADDRESS|IP address/i.test(text))
    setup = "The address key is limited to certain IP addresses. In Google Cloud > Credentials, set the key's application restriction to None.";
  else if (/API_KEY_INVALID|API key not valid|API_KEY_EXPIRED/i.test(text))
    setup = "Google says the address key isn't valid. Copy the key again from Google Cloud > Credentials into the GOOGLE_MAPS_API_KEY secret in Supabase.";
  else if (/BILLING|billing/i.test(text))
    setup = "Google needs billing turned on for the project that owns the address key (Google Cloud > Billing).";
  else if (/PERMISSION_DENIED|Permission denied/i.test(text) || err.code === 403)
    setup = "Google refused the address key. In Google Cloud, turn on \"Places API (New)\" (not the older \"Places API\") for the key's project, and make sure the key's API restrictions include it.";
  return { message, setup };
}
