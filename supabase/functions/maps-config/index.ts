// Google Maps browser key for the satellite measuring tool and house photos.
//
// The key lives in the GOOGLE_MAPS_BROWSER_KEY secret and is only handed to
// signed-in owners, admins and staff. It must be restricted in Google Cloud
// to the app's web address (HTTP referrers), because a browser key is
// visible to whoever uses the page. It is separate from GOOGLE_MAPS_API_KEY,
// the server key address autofill uses, which never leaves the server.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json } from "../_shared/messaging.ts";
import { companyUser } from "../_shared/stripe.ts";

const STAFF = ["owner", "admin", "staff"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const admin = adminClient();
    const who = await companyUser(admin, req, String(body?.organization_id || ""));
    if (!who) return json({ error: "Sign in again." }, 401);
    if (!STAFF.includes(who.role)) return json({ error: "Only company staff can use the map." }, 403);
    const key = Deno.env.get("GOOGLE_MAPS_BROWSER_KEY") || "";
    if (!key) return json({ enabled: false });
    return json({ enabled: true, key });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : String(error) }, 500);
  }
});
