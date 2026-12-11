"use client";
// /unsubscribe?t=… from a marketing email footer. Unsubscribes right away
// (the law asks for no login and no extra steps) and offers an undo.
import "../theme/design-system.css";
import "../theme/auth.css";
import { useEffect, useState } from "react";
import { callFunction } from "../payments";

export default function Unsubscribe() {
  const [state, setState] = useState<{ company?: string; status?: string; error?: string; busy?: boolean }>({ busy: true });
  const token = typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("t") || "";
  const run = async (action: "unsubscribe" | "resubscribe") => {
    setState((s) => ({ ...s, busy: true }));
    const { data, error } = await callFunction<{ company: string; status: string }>("marketing-public", { action, token });
    setState(error ? { error } : { company: data?.company, status: data?.status });
  };
  useEffect(() => {
    if (token) void run("unsubscribe");
    else setState({ error: "This link is missing its code. Use the link from the bottom of the email." });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <main className="ds-auth">
      <section className="ds-auth-card" style={{ maxWidth: 440, margin: "12vh auto", padding: 32 }}>
        {state.busy ? (
          <p>One moment…</p>
        ) : state.error ? (
          <>
            <h1>Something went wrong</h1>
            <p>{state.error}</p>
          </>
        ) : state.status === "subscribed" ? (
          <>
            <h1>You&apos;re back on the list</h1>
            <p>You&apos;ll get occasional deals and news from {state.company} again.</p>
            <button className="ds-btn" onClick={() => void run("unsubscribe")}>Unsubscribe</button>
          </>
        ) : (
          <>
            <h1>You&apos;re unsubscribed</h1>
            <p>
              You won&apos;t get marketing emails from {state.company} anymore. You&apos;ll still get emails about your
              service, like visit reminders and receipts.
            </p>
            <button className="ds-btn ds-btn-ghost" onClick={() => void run("resubscribe")}>
              Oops, keep me subscribed
            </button>
          </>
        )}
      </section>
    </main>
  );
}
