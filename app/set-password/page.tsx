"use client";
import { useEffect, useState } from "react";
import "../theme/auth.css";
import { supabase } from "../supabase";
import { useAuthSession } from "../use-auth-session";
export default function SetPassword() {
  const { session, loading, callbackError } = useAuthSession();
  const [password, setPassword] = useState(""),
    [confirm, setConfirm] = useState(""),
    [error, setError] = useState(""),
    [done, setDone] = useState(false),
    [busy, setBusy] = useState(false),
    [verifyingToken, setVerifyingToken] = useState(false);
  const portal =
    typeof window === "undefined"
      ? ""
      : new URLSearchParams(window.location.search).get("portal") || "";
  const admin =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("admin") === "1";
  const destination = admin ? "/admin" : portal ? `/portal/${portal}` : "/";
  useEffect(() => {
    if (callbackError) setError(callbackError);
  }, [callbackError]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search),
      tokenHash = params.get("token_hash"),
      type = params.get("type");
    if (!tokenHash || type !== "recovery") return;
    setVerifyingToken(true);
    void supabase.auth
      .verifyOtp({ token_hash: tokenHash, type: "recovery" })
      .then(({ error }) => {
        if (error) setError("This password setup link is invalid or expired. Request a fresh link and use the newest message.");
        else {
          params.delete("token_hash");
          params.delete("type");
          const query = params.toString();
          window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
        }
        setVerifyingToken(false);
      });
  }, []);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== confirm) return setError("Passwords do not match.");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) return setError(error.message);
    setDone(true);
  };
  if (loading || verifyingToken)
    return (
      <div className="ds-auth-state ds-loading-screen" role="status">
        <span className="ds-spinner" />
        <p>Getting your password setup ready…</p>
      </div>
    );
  if (done)
    return (
      <main className="ds-auth-state">
        <div className="ds-auth-card">
          <span className="ds-auth-tag sp-ok">Password saved</span>
          <h2>You&apos;re all set.</h2>
          <p className="ds-auth-sub">From now on, sign in with your email and this password.</p>
          <a className="ds-auth-submit" href={destination}>{admin ? "Open the admin" : "Open your portal"}</a>
        </div>
      </main>
    );
  if (!session)
    return (
      <main className="ds-auth-state">
        <div className="ds-auth-card">
          <span className="ds-auth-tag ds-auth-tag-bad">Link expired</span>
          <h2>This password setup link is invalid or expired.</h2>
          <p className="ds-auth-sub">On the sign-in screen, use Forgot password to get a fresh link.</p>
          {error && <div className="ds-auth-error sp-error">{error}</div>}
          <a className="ds-auth-submit" href={destination}>Back to sign in</a>
        </div>
      </main>
    );
  return (
    <main className="ds-auth-state">
      <div className="ds-auth-card">
        <span className="ds-auth-tag sp-ok">One-time setup</span>
        <h2>Create your password</h2>
        <p className="ds-auth-sub">Use at least 8 characters. After this, you sign in with your email and password.</p>
        <form className="ds-auth-form" onSubmit={save}>
          <label htmlFor="sp-new">New password</label>
          <input id="sp-new" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
          <label htmlFor="sp-confirm">Confirm password</label>
          <input id="sp-confirm" type="password" autoComplete="new-password" minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <button className="ds-auth-submit" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
          {error && <div className="ds-auth-error">{error}</div>}
        </form>
      </div>
    </main>
  );
}
