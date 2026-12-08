import { createClient } from "@supabase/supabase-js";

const url = "https://fnanozxzisjryotyntwl.supabase.co";
const publishableKey = "sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg";

// Read the auth callback type before the client consumes and clears the URL hash,
// so pages can still tell that a link was a password-recovery link.
export const initialAuthCallbackType =
  typeof window === "undefined"
    ? null
    : new URLSearchParams(window.location.hash.slice(1)).get("type") ||
      new URLSearchParams(window.location.search).get("type");

// A single browser client owns the refresh token, storage, and auth event stream.
// Multiple clients can race a rotated refresh token and make a valid login appear
// to sign itself back out immediately.
export const supabase = createClient(url, publishableKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
