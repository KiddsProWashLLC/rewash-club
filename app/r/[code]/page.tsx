"use client";
// The customer's review link (/r/<code>), sent by the "Ask for a Google
// review" automation. Everyone sees the same thing: a big "Leave a Google
// review" button and, below it, a way to tell the company privately. We
// never ask for stars first and never hide the Google button (Google bans
// "review gating"). Tapping Google or sending feedback stops the reminders.
import "../../reviews-public.css";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "../../supabase";
import { applyBrandColors } from "../../tenant-brand";

type Info = {
  company: string;
  logo_url: string | null;
  primary_color: string | null;
  accent_color: string | null;
  support_email: string | null;
  first_name: string;
  has_google: boolean;
  rating: number | null;
  review_count: number | null;
  clicked: boolean;
  feedback_sent: boolean;
};

export default function ReviewLinkPage() {
  const { code } = useParams<{ code: string }>();
  const [info, setInfo] = useState<Info | null>(null),
    [loading, setLoading] = useState(true),
    [mode, setMode] = useState<"ask" | "private" | "thanks">("ask"),
    [stars, setStars] = useState(0),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    supabase.rpc("care_review_page", { p_code: code }).then(({ data }) => {
      const d = (data as Info) || null;
      setInfo(d);
      if (d) applyBrandColors({ primary_color: d.primary_color || "", accent_color: d.accent_color || "" });
      setLoading(false);
    });
  }, [code]);

  const goGoogle = async () => {
    setBusy(true);
    setError("");
    const { data, error: e } = await supabase.rpc("care_review_click", { p_code: code });
    if (e || !data) {
      setBusy(false);
      return setError("The Google link isn't working right now. Please try again in a minute.");
    }
    window.location.assign(String(data));
  };
  const sendPrivate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (message.trim().length < 2) return setError("Write a few words first.");
    setBusy(true);
    setError("");
    const { error: e } = await supabase.rpc("care_review_feedback", { p_code: code, p_rating: stars || null, p_message: message.trim() });
    setBusy(false);
    if (e) return setError(e.message || "That didn't send. Please try again.");
    setMode("thanks");
  };

  if (loading)
    return (
      <main className="rp-page" role="status">
        <p className="rp-fine">Opening…</p>
      </main>
    );
  if (!info)
    return (
      <main className="rp-page">
        <div className="rp-box">
          <h1>This link isn’t working</h1>
          <p>Check that you opened the whole link from your text or email.</p>
        </div>
      </main>
    );
  const name = info.first_name?.trim();
  const logo = info.logo_url ? (
    // eslint-disable-next-line @next/next/no-img-element -- company logos come from Supabase storage
    <img className="rp-logo" src={info.logo_url} alt={info.company} />
  ) : (
    <span className="rp-company">{info.company}</span>
  );

  return (
    <main className="rp-page">
      <div className="rp-box">
        {logo}
        {mode === "thanks" ? (
          <>
            <h1>Thank you{name ? `, ${name}` : ""}</h1>
            <p>{info.company} got your message and will reach out to make it right.</p>
            {info.has_google && (
              <p className="rp-fine">
                You’re still welcome to share a public review on Google anytime.{" "}
                <button className="rp-link-btn" onClick={goGoogle} disabled={busy}>
                  Leave a Google review
                </button>
              </p>
            )}
          </>
        ) : mode === "private" ? (
          <>
            <h1>Tell {info.company} privately</h1>
            <p>Only {info.company} sees this. They read every message.</p>
            <form className="rp-form" onSubmit={sendPrivate}>
              <span className="rp-label">How did we do? (optional)</span>
              <div className="rp-pick" role="radiogroup" aria-label="Stars">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} star${n === 1 ? "" : "s"}`} className={n <= stars ? "on" : ""} onClick={() => setStars(n)}>
                    ★
                  </button>
                ))}
              </div>
              <label htmlFor="rp-msg">What should they know?</label>
              <textarea id="rp-msg" maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
              <button className="rp-send" disabled={busy}>
                {busy ? "Sending…" : "Send to " + info.company}
              </button>
              {error && <p className="rp-error">{error}</p>}
            </form>
            {info.has_google && (
              <button className="rp-link-btn" onClick={goGoogle} disabled={busy}>
                Leave a public Google review instead
              </button>
            )}
          </>
        ) : (
          <>
            <div className="rp-big-stars" aria-hidden="true">
              ★★★★★
            </div>
            <h1>Thanks for choosing {info.company}{name ? `, ${name}` : ""}!</h1>
            <p>Would you share how it went? A quick Google review takes about 30 seconds and helps your neighbors find a company they can trust.</p>
            {info.has_google ? (
              <button className="rp-google-btn" onClick={goGoogle} disabled={busy}>
                <span className="rp-g" aria-hidden="true">
                  G
                </span>
                {busy ? "Opening Google…" : "Leave a Google review"}
              </button>
            ) : (
              <p className="rp-fine">{info.company} hasn’t added their Google link yet.</p>
            )}
            {error && <p className="rp-error">{error}</p>}
            <button className="rp-link-btn" onClick={() => setMode("private")}>
              Something not right? Tell us privately
            </button>
          </>
        )}
      </div>
      <small className="rp-powered">Powered by ReWash Club</small>
    </main>
  );
}
