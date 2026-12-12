"use client";
// Google sends a company owner back here after "Connect Google Business
// Profile" (Reviews > Get reviews). We trade Google's code for access, they
// pick the location if they manage more than one, and reviews start
// syncing. The redirect address (https://app.rewashclub.com/google-connect)
// is registered on ReWash Club's Google OAuth client.
import "../automations.css";
import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { callFunction } from "../payments";

type Loc = { location: string; title: string; address: string };

const backToAdmin = () => {
  sessionStorage.setItem("rewash:reviews-tab", "setup");
  sessionStorage.setItem("rewash:admin-page", "Reviews");
  window.location.replace("/admin#reviews");
};

export default function GoogleConnectPage() {
  const [locations, setLocations] = useState<Loc[] | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(""),
    [done, setDone] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code") || "";
    const state = params.get("state") || "";
    window.history.replaceState(null, "", "/google-connect");
    if (params.get("error")) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address Google sent back
      setError(params.get("error") === "access_denied" ? "Google wasn't connected because the sign-in was cancelled." : "Google didn't finish connecting.");
      return;
    }
    if (!code || !state) {
      setError("This page is only used while connecting Google. Start again from Reviews.");
      return;
    }
    supabase.auth.getSession().then(async ({ data }) => {
      if (!data.session) {
        setError("You're signed out. Sign in to ReWash Club, then tap Connect Google again.");
        return;
      }
      const result = await callFunction<{ connected?: string; locations?: Loc[] }>("google-business", { action: "connect_finish", code, state });
      if (result.error) setError(result.error);
      else if (result.data?.connected) setDone(result.data.connected);
      else setLocations(result.data?.locations || []);
    });
  }, []);

  const pick = async (l: Loc) => {
    setBusy(l.location);
    setError("");
    const result = await callFunction<{ connected: string }>("google-business", { action: "choose_location", location: l.location });
    setBusy("");
    if (result.error) return setError(result.error);
    setDone(result.data?.connected || l.title);
  };

  return (
    <main className="au-connect">
      <section className="au-connect-card">
        <h1>{done ? "Google is connected" : "Connect Google Business Profile"}</h1>
        {done ? (
          <>
            <p>Reviews for {done} will show up in Reviews and keep coming in on their own.</p>
            <button className="au-connect-btn" onClick={backToAdmin}>
              Back to Reviews
            </button>
          </>
        ) : error ? (
          <>
            <p className="au-connect-bad">{error}</p>
            <button className="au-connect-btn" onClick={backToAdmin}>
              Back to Reviews
            </button>
          </>
        ) : !locations ? (
          <p>Connecting to Google…</p>
        ) : (
          <>
            <p>Which location should we pull reviews from?</p>
            <div className="au-connect-pages">
              {locations.map((l) => (
                <button key={l.location} className="au-connect-page" disabled={Boolean(busy)} onClick={() => pick(l)}>
                  <b>{l.title}</b>
                  <small>{busy === l.location ? "Connecting…" : l.address}</small>
                </button>
              ))}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
