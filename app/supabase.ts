import { createClient } from "@supabase/supabase-js";

const url = "https://fnanozxzisjryotyntwl.supabase.co";
const publishableKey = "sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg";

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
