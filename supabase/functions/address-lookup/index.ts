// Address suggestions as you type, from Google Places (New).
// Signed-in users only (this function keeps Supabase's JWT check on).
// Needs the GOOGLE_MAPS_API_KEY secret. Without it, it answers
// { disabled: true } and the address fields work as plain text boxes.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { cors, json } from "../_shared/messaging.ts";
import { addressFromComponents, suggestionsFrom } from "../_shared/address.mjs";

const PLACES = "https://places.googleapis.com/v1";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const key = Deno.env.get("GOOGLE_MAPS_API_KEY");
  if (!key) return json({ disabled: true });
  try {
    const body = await req.json();
    const session = String(body.session || "").slice(0, 64) || undefined;
    if (body.action === "details") {
      const id = String(body.id || "");
      if (!/^[A-Za-z0-9_-]{10,300}$/.test(id)) return json({ error: "Unknown place." }, 400);
      const res = await fetch(`${PLACES}/places/${id}${session ? `?sessionToken=${encodeURIComponent(session)}` : ""}`, {
        headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": "addressComponents" },
      });
      const data = await res.json();
      if (!res.ok) return json({ error: data?.error?.message || "Address lookup failed." }, 502);
      return json({ address: addressFromComponents(data.addressComponents) });
    }
    const input = String(body.input || "").trim().slice(0, 200);
    if (input.length < 3) return json({ suggestions: [] });
    const res = await fetch(`${PLACES}/places:autocomplete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key },
      body: JSON.stringify({
        input,
        sessionToken: session,
        includedRegionCodes: ["us"],
        includedPrimaryTypes: ["street_address", "premise", "subpremise"],
      }),
    });
    const data = await res.json();
    if (!res.ok) return json({ error: data?.error?.message || "Address lookup failed." }, 502);
    return json({ suggestions: suggestionsFrom(data) });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Address lookup failed." }, 500);
  }
});
