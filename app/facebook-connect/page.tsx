"use client";
// Facebook sends a company owner back here after "Connect Facebook"
// (Automations > Lead sources). We trade Facebook's code for the list of
// Pages they manage, they pick the business Page, and new Lead Ads leads
// from that Page start arriving as leads. The redirect address
// (https://app.rewashclub.com/facebook-connect) is registered in the Meta app.
import "../automations.css";
import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { callFunction } from "../payments";

type Page = { id: string; name: string; connected_here: boolean; connected_elsewhere: boolean };

const backToAdmin = () => {
  sessionStorage.setItem("rewash:automations-tab", "sources");
  sessionStorage.setItem("rewash:admin-page", "Automations");
  window.location.replace("/admin#automations");
};

export default function FacebookConnectPage() {
  const [pages, setPages] = useState<Page[] | null>(null),
    [state, setState] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(""),
    [done, setDone] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code") || "";
    const st = params.get("state") || "";
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address Facebook sent back
    setState(st);
    // Keep the code out of the address bar and history.
    window.history.replaceState(null, "", "/facebook-connect");
    if (params.get("error")) {
      setError(params.get("error_reason") === "user_denied" ? "Facebook wasn't connected because the sign-in was cancelled." : params.get("error_description") || "Facebook didn't finish connecting.");
      return;
    }
    if (!code || !st) {
      setError("This page is only used while connecting Facebook. Start again from Automations > Lead sources.");
      return;
    }
    supabase.auth.getSession().then(async ({ data }) => {
      if (!data.session) {
        setError("You're signed out. Sign in to ReWash Club, then tap Connect Facebook again.");
        return;
      }
      const result = await callFunction<{ pages: Page[] }>("lead-intake", { action: "facebook_pages", code, state: st });
      if (result.error) setError(result.error);
      else setPages(result.data?.pages || []);
    });
  }, []);

  const pick = async (page: Page) => {
    setBusy(page.id);
    setError("");
    const result = await callFunction("lead-intake", { action: "facebook_connect", state, page_id: page.id });
    setBusy("");
    if (result.error) return setError(result.error);
    setDone(page.name);
  };

  return (
    <main className="au-connect">
      <section className="au-connect-card">
        <h1>{done ? "Facebook is connected" : "Connect Facebook lead forms"}</h1>
        {done ? (
          <>
            <p>New leads from {done}’s lead forms will now show up in Leads within seconds and start your automations.</p>
            <button className="au-connect-btn" onClick={backToAdmin}>
              Back to Automations
            </button>
          </>
        ) : error ? (
          <>
            <p className="au-connect-bad">{error}</p>
            <button className="au-connect-btn" onClick={backToAdmin}>
              Back to Automations
            </button>
          </>
        ) : !pages ? (
          <p>Getting your Facebook Pages…</p>
        ) : pages.length === 0 ? (
          <>
            <p>Facebook didn’t share any Pages. Try again and, when Facebook asks, choose your business Page and leave every permission turned on. You need to be an admin of the Page.</p>
            <button className="au-connect-btn" onClick={backToAdmin}>
              Back to Automations
            </button>
          </>
        ) : (
          <>
            <p>Which Page runs your lead ads?</p>
            {pages.map((p) => (
              <button key={p.id} className="au-connect-page" disabled={Boolean(busy) || p.connected_elsewhere} onClick={() => pick(p)}>
                <span>{p.name}</span>
                <small>{busy === p.id ? "Connecting…" : p.connected_here ? "Connected, tap to refresh" : p.connected_elsewhere ? "Used by another company" : "Connect"}</small>
              </button>
            ))}
          </>
        )}
      </section>
    </main>
  );
}
