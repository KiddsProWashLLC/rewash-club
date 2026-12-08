"use client";
import "./public-agreement.css";
import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { billingSummary, termsParagraphs } from "../plan-helpers";
const money = (n: any) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    Number(n || 0),
  );
export default function PublicAgreement() {
  const [token, setToken] = useState(""),
    [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [accepted, setAccepted] = useState(false),
    [declining, setDeclining] = useState(false),
    [declined, setDeclined] = useState(false),
    [declineReason, setDeclineReason] = useState(""),
    [acceptanceWarning, setAcceptanceWarning] = useState(""),
    [name, setName] = useState(""),
    [agree, setAgree] = useState(false),
    [sms, setSms] = useState(false),
    [phone, setPhone] = useState("");
  useEffect(() => {
    const value =
      new URLSearchParams(window.location.search).get("token") || "";
    setToken(value);
    void (async () => {
      const { data, error } = await supabase.functions.invoke(
        "public-agreement",
        { body: { token: value, action: "view" } },
      );
      if (error || data?.error)
        setError(
          data?.error || error?.message || "Agreement could not be opened.",
        );
      else {
        setData(data);
        setName(`${data.member.first_name} ${data.member.last_name}`);
        setPhone(data.member.phone || "");
      }
      setLoading(false);
    })();
  }, []);
  const accept = async () => {
    if (!agree) return setError("Check the agreement box before accepting.");
    setBusy(true);
    setError("");
    const { data: result, error } = await supabase.functions.invoke(
      "public-agreement",
      {
        body: {
          token,
          action: "accept",
          name,
          sms_opt_in: sms,
          mobile_phone: phone,
          origin: window.location.origin,
        },
      },
    );
    setBusy(false);
    let failure = result?.error || error?.message || "";
    if (error && "context" in error) {
      try {
        const details = await (error as any).context.json();
        failure = details?.error || failure;
      } catch {}
    }
    if (error || result?.error)
      return setError(failure || "Agreement could not be accepted.");
    setAcceptanceWarning(result?.warning || "");
    setAccepted(true);
  };
  const decline = async () => {
    setBusy(true);
    setError("");
    const { data: result, error } = await supabase.functions.invoke(
      "public-agreement",
      { body: { token, action: "decline", reason: declineReason } },
    );
    setBusy(false);
    let failure = result?.error || error?.message || "";
    if (error && "context" in error) {
      try {
        const details = await (error as any).context.json();
        failure = details?.error || failure;
      } catch {}
    }
    if (error || result?.error || !result?.declined)
      return setError(failure || "Agreement could not be declined.");
    setDeclined(true);
  };
  if (loading)
    return (
      <main className="public-agreement-state">
        <div className="rewash-login-mark">RW</div>
        <h1>Opening your agreement…</h1>
      </main>
    );
  if (error && !data)
    return (
      <main className="public-agreement-state">
        <div className="rewash-login-mark">RW</div>
        <h1>We could not open this agreement.</h1>
        <p>{error}</p>
      </main>
    );
  if (accepted)
    return (
      <main className="public-agreement-state success">
        <div className="rewash-login-mark">RW</div>
        <span>AGREEMENT ACCEPTED</span>
        <h1>
          Welcome to {data.organization.program_name}, {data.member.first_name}.
        </h1>
        <p>
          {acceptanceWarning ||
            (sms
              ? "We emailed and texted your secure password setup link. Create your password once, then use your email and password whenever you return."
              : "We emailed your secure password setup link. Create your password once, then use your email and password whenever you return.")}
        </p>
      </main>
    );
  if (declined)
    return (
      <main className="public-agreement-state">
        <div className="rewash-login-mark">RW</div>
        <span>AGREEMENT DECLINED</span>
        <h1>Thanks for letting us know, {data.member.first_name}.</h1>
        <p>
          {data.organization.name} has been notified. If you change your mind,
          contact them and they can send a new agreement.
        </p>
      </main>
    );
  const a = data.agreement,
    o = data.organization,
    m = data.member,
    p = data.property,
    schedule = a.service_schedule || {},
    billing = billingSummary(a);
  return (
    <main
      className="public-agreement"
      style={
        {
          "--agreement-primary": o.primary_color || "#0797b4",
          "--agreement-accent": o.accent_color || "#ef4050",
        } as any
      }
    >
      <header>
        {o.logo_url ? <img src={o.logo_url} alt={o.name} /> : <b>{o.name}</b>}
        <span>
          <small>SERVICE AGREEMENT</small>
          <strong>{a.status}</strong>
        </span>
      </header>
      <section className="agreement-public-hero">
        <p>{o.program_name.toUpperCase()}</p>
        <h1>{a.title}</h1>
        <span>
          Prepared for {m.first_name} {m.last_name} · {p?.address_line1},{" "}
          {p?.city}, {p?.state} {p?.postal_code}
        </span>
        <div>
          <button onClick={() => window.print()}>Download / print PDF</button>
          <small>No login required</small>
        </div>
      </section>
      <section className="agreement-public-pricing">
        {billing.setup > 0 && (
          <article>
            <small>Initial payment</small>
            <b>{money(billing.setup)}</b>
          </article>
        )}
        <article>
          <small>{billing.cadence} payment</small>
          <b>{money(billing.recurring)}</b>
        </article>
        <article>
          <small>Annual value</small>
          <b>{money(billing.annual)}</b>
        </article>
      </section>
      <section className="agreement-public-card">
        <p className="public-kicker">SERVICE SCHEDULE</p>
        <h2>What is included</h2>
        {[1, 2, 3, 4].map((q) => (
          <article className="public-visit" key={q}>
            <b>
              {
                [
                  "Initial Visit",
                  "Second Visit",
                  "Third Visit",
                  "Fourth Visit",
                ][q - 1]
              }
            </b>
            <div>
              {Object.entries(schedule)
                .filter(
                  ([service, visits]) =>
                    service !== "_labels" &&
                    Array.isArray(visits) &&
                    (visits as any[]).includes(q),
                )
                .map(([service]) => (
                  <span key={service}>✓ {service}</span>
                ))}
            </div>
          </article>
        ))}
      </section>
      <section className="agreement-public-card">
        <p className="public-kicker">MEMBER BENEFITS</p>
        <h2>Included with your plan</h2>
        <ul>
          {(a.included_benefits || []).map((x: string) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </section>
      <section className="agreement-public-card terms">
        <p className="public-kicker">TERMS</p>
        <h2>Service agreement</h2>
        {termsParagraphs(a.terms).map((x: string, i: number) => (
          <p key={i}>{x}</p>
        ))}
      </section>
      {!["sent", "viewed"].includes(a.status) ? (
        <section className="agreement-public-accept">
          <p className="public-kicker">STATUS</p>
          <h2>
            {a.status === "accepted"
              ? "This agreement has already been accepted."
              : a.status === "declined"
                ? "This agreement was declined."
                : "This agreement is no longer open for acceptance."}
          </h2>
          {a.status === "accepted" && (
            <a href={`/portal/${o.slug}`}>Open your {o.program_name} portal →</a>
          )}
        </section>
      ) : (
      <section className="agreement-public-accept">
        <p className="public-kicker">ACCEPTANCE</p>
        <h2>Ready to join?</h2>
        <label>
          Legal name
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="public-check">
          <input
            type="checkbox"
            checked={agree}
            onChange={(e) => setAgree(e.target.checked)}
          />
          <span>
            I reviewed the services, pricing, benefits, and complete agreement
            and agree to these terms.
          </span>
        </label>
        <div className="public-sms">
          <label>
            Mobile number
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          <label className="public-check">
            <input
              type="checkbox"
              checked={sms}
              onChange={(e) => setSms(e.target.checked)}
            />
            <span>
              I agree to optional service-related text messages from {o.name}.
              Message frequency varies. Message and data rates may apply. Reply
              STOP to opt out or HELP for help. Consent is not a condition of
              purchase.
            </span>
          </label>
        </div>
        {error && <div className="public-error">{error}</div>}
        <button
          className="public-accept-button"
          disabled={busy || !agree}
          onClick={accept}
        >
          {busy ? "Accepting…" : "Accept agreement"}
        </button>
        <small>
          After acceptance, we will email you a one-time link to create your
          portal password.
        </small>
        {!declining ? (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => setDeclining(true)}
          >
            Not interested? Decline this agreement
          </button>
        ) : (
          <div className="public-sms">
            <label>
              Optional note for {o.name}
              <input
                value={declineReason}
                maxLength={1000}
                onChange={(e) => setDeclineReason(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void decline()}
            >
              {busy ? "Declining…" : "Decline agreement"}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => setDeclining(false)}
            >
              Keep reviewing
            </button>
          </div>
        )}
      </section>
      )}
      <footer>
        <b>{o.name}</b>
        <span>Powered by ReWash Club</span>
        <a href={`mailto:${o.support_email}`}>Questions? Contact us</a>
      </footer>
    </main>
  );
}
