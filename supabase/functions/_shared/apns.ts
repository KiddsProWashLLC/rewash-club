// Apple push notifications for the ReWash Club iPhone app (mobile/).
//
// Needs four function secrets, from an APNs key made in the Apple Developer
// account (Certificates, Identifiers & Profiles > Keys > Apple Push
// Notifications service):
//   APNS_KEY_ID       the key's 10-character Key ID
//   APNS_TEAM_ID      the 10-character Team ID (Membership details)
//   APNS_PRIVATE_KEY  the whole text of the downloaded AuthKey_XXXX.p8 file
//   APNS_BUNDLE_ID    optional, defaults to com.rewashclub.mobile
// Without them, pushes report "not_configured" and nothing else changes.

const PRODUCTION = "https://api.push.apple.com";
const SANDBOX = "https://api.sandbox.push.apple.com";

export const apnsConfigured = () =>
  Boolean(
    Deno.env.get("APNS_KEY_ID") &&
      Deno.env.get("APNS_TEAM_ID") &&
      Deno.env.get("APNS_PRIVATE_KEY"),
  );

const b64url = (bytes: Uint8Array | string) => {
  const raw =
    typeof bytes === "string"
      ? bytes
      : String.fromCharCode(...bytes);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

let cached: { jwt: string; at: number } | null = null;

// Apple wants the same signed token reused for up to an hour, and refuses
// tokens that change too often, so one is kept for 45 minutes.
async function providerToken() {
  if (cached && Date.now() - cached.at < 45 * 60_000) return cached.jwt;
  const pem = Deno.env.get("APNS_PRIVATE_KEY")!.replace(/\\n/g, "\n");
  const der = Uint8Array.from(
    atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")),
    (c) => c.charCodeAt(0),
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "ES256", kid: Deno.env.get("APNS_KEY_ID") }))}.${b64url(
    JSON.stringify({ iss: Deno.env.get("APNS_TEAM_ID"), iat }),
  )}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      new TextEncoder().encode(unsigned),
    ),
  );
  cached = { jwt: `${unsigned}.${b64url(signature)}`, at: Date.now() };
  return cached.jwt;
}

export type PushMessage = {
  title: string;
  body?: string | null;
  // Groups a company's alerts together on the lock screen.
  threadId?: string;
  // Read by the app when the notification is tapped.
  data?: Record<string, string | null | undefined>;
};

export type PushResult = { token: string; ok: boolean; gone: boolean; error?: string };

async function sendOnce(host: string, token: string, payload: string) {
  const response = await fetch(`${host}/3/device/${token}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${await providerToken()}`,
      "apns-topic": Deno.env.get("APNS_BUNDLE_ID") || "com.rewashclub.mobile",
      "apns-push-type": "alert",
      "apns-priority": "10",
      "content-type": "application/json",
    },
    body: payload,
  });
  if (response.ok) return { ok: true, reason: "" , status: 200 };
  const result = await response.json().catch(() => ({}));
  return { ok: false, reason: String(result?.reason || response.status), status: response.status };
}

// Sends one alert to each phone. App Store and TestFlight builds use Apple's
// production servers; a build run straight from Xcode uses the sandbox, so a
// token production doesn't know is tried there once.
export async function sendPush(tokens: string[], message: PushMessage): Promise<PushResult[]> {
  const payload = JSON.stringify({
    aps: {
      alert: { title: message.title, ...(message.body ? { body: message.body } : {}) },
      sound: "default",
      ...(message.threadId ? { "thread-id": message.threadId } : {}),
    },
    ...Object.fromEntries(
      Object.entries(message.data || {}).filter(([, v]) => v != null && v !== ""),
    ),
  });
  const results: PushResult[] = [];
  for (const token of tokens) {
    try {
      let sent = await sendOnce(PRODUCTION, token, payload);
      if (!sent.ok && sent.reason === "BadDeviceToken") {
        const sandbox = await sendOnce(SANDBOX, token, payload);
        if (sandbox.ok || sandbox.reason !== "BadDeviceToken") sent = sandbox;
      }
      results.push({
        token,
        ok: sent.ok,
        // The app was deleted, or the token was never valid: stop sending.
        gone: sent.status === 410 || sent.reason === "BadDeviceToken" || sent.reason === "Unregistered",
        error: sent.ok ? undefined : sent.reason,
      });
    } catch (error) {
      results.push({ token, ok: false, gone: false, error: (error as Error).message });
    }
  }
  return results;
}
