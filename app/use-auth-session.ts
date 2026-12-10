"use client";

import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

/**
 * Supabase announces the login again (SIGNED_IN / TOKEN_REFRESHED) every time
 * the tab becomes visible and whenever the token refreshes, each time with a new
 * session object. Pages key their loading on the session, so passing every new
 * object on made the whole admin reload when you came back to the tab, which
 * threw away any form in progress. Only hand out a new session when the person,
 * their email or their role/company actually changed. The Supabase client keeps
 * its own fresh token for requests, so the stored object never goes stale.
 */
export function sameLogin(a: Session | null, b: Session | null) {
  if (!a || !b) return a === b;
  return (
    a.user.id === b.user.id &&
    a.user.email === b.user.email &&
    JSON.stringify(a.user.app_metadata || {}) ===
      JSON.stringify(b.user.app_metadata || {})
  );
}

export function useAuthSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [callbackError, setCallbackError] = useState("");

  useEffect(() => {
    let active = true;
    let authEventVersion = 0;

    const hash = new URLSearchParams(window.location.hash.slice(1));
    const description = hash.get("error_description");
    if (description) {
      setCallbackError(description.replace(/\+/g, " "));
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }

    // Subscribe before reading storage. Supabase can finish processing a magic-link
    // redirect while getSession() is still pending; the version guard prevents an
    // older null result from overwriting the newly established session.
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!active) return;
      authEventVersion += 1;
      setSession((current) => (sameLogin(current, next) ? current : next));
      if (next) setCallbackError("");
      setLoading(false);
    });

    const versionAtRead = authEventVersion;
    void Promise.race([
      supabase.auth.getSession(),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error("Timed out while checking your saved login. Close other tabs of this site and reload.")),
          15000,
        ),
      ),
    ])
      .then(({ data: result, error }) => {
        if (!active || authEventVersion !== versionAtRead) return;
        setSession((current) =>
          sameLogin(current, result.session) ? current : result.session,
        );
        if (error) setCallbackError(error.message);
        setLoading(false);
      })
      .catch((error: unknown) => {
        // A stale saved login (e.g. "Invalid Refresh Token") must fall back to
        // the sign-in form instead of leaving the page on its loading screen.
        if (!active) return;
        setSession(null);
        setCallbackError(
          error instanceof Error ? error.message : "Please sign in again.",
        );
        setLoading(false);
      });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  return { session, loading, callbackError };
}
