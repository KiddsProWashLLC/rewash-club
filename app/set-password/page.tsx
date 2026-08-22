"use client";
import { useEffect, useState } from "react";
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
      <main className="not-invited">
        <h1>Preparing password setup…</h1>
      </main>
    );
  if (done)
    return (
      <main className="not-invited">
        <span>PASSWORD CREATED</span>
        <h1>Your portal is ready.</h1>
        <p>Use your email and new password whenever you return.</p>
        <a href={destination}>
          {admin ? "Open admin portal" : "Open member portal"}
        </a>
      </main>
    );
  if (!session)
    return (
      <main className="not-invited">
        <span>SETUP LINK NEEDED</span>
        <h1>This password setup link is invalid or expired.</h1>
        <p>
          Use Forgot password on the sign-in screen to request a fresh link.
        </p>
        <a href={destination}>Return to sign in</a>
      </main>
    );
  return (
    <main className="auth-page">
      <section className="auth-brand">
        <div className="rewash-login-mark">RW</div>
        <div>
          <small>ONE-TIME ACCOUNT SETUP</small>
          <h1>
            Create your
            <br />
            portal password.
          </h1>
          <p>
            After this, sign in with your email and password. No recurring email
            links.
          </p>
        </div>
      </section>
      <section className="auth-card">
        <div>
          <p className="eyebrow">SECURE PASSWORD</p>
          <h2>Choose your password</h2>
          <p>Use at least 8 characters.</p>
        </div>
        <form onSubmit={save}>
          <label>
            New password
            <input
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label>
            Confirm password
            <input
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </label>
          <button disabled={busy}>
            {busy ? "Saving…" : "Create password →"}
          </button>
        </form>
        {error && <div className="auth-error">{error}</div>}
      </section>
    </main>
  );
}
