"use client";

import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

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
      setSession(next);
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
        setSession(result.session);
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
