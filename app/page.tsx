"use client";
import { setCompanyTimeZone } from "./company-time.mjs";
import { ToastStack, useToasts } from "./toast";
import { useEffect, useState } from "react";
import { initialAuthCallbackType, supabase } from "./supabase";
import { primaryFirst } from "./primary-home";
import "./theme/auth.css";
import { useAuthSession } from "./use-auth-session";
import LiveMemberPortal from "./live-member-portal";
import { closedReason, likeExact, portalOpen } from "./plan-helpers";
import MemberAgreements from "./member-agreements";
import MarketingSite from "./marketing-site";
import {
  FALLBACK_BRAND,
  useTenantBrandDom,
  type TenantBrand,
} from "./tenant-brand";
type MemberRecord = {
  id: string;
  organization_id?: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  member_number: string;
  status: string;
  onboarding_complete: boolean;
  notification_email: boolean;
  auth_user_id?: string | null;
  properties?: any[];
  memberships?: any[];
};

export default function Home({ tenantSlug }: { tenantSlug?: string } = {}) {
  const { session, loading: authLoading, callbackError } = useAuthSession();
  const [member, setMember] = useState<MemberRecord | null>(null),
    [checked, setChecked] = useState(false),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [sent, setSent] = useState(false),
    [error, setError] = useState(""),
    [brand, setBrand] = useState<TenantBrand>(FALLBACK_BRAND),
    [brandChecked, setBrandChecked] = useState(false),
    [choices, setChoices] = useState<{ name: string; slug: string }[]>([]),
    [hostChecked, setHostChecked] = useState(false),
    [marketingHost, setMarketingHost] = useState(false);
  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    setMarketingHost(
      host === "rewashclub.com" || host === "www.rewashclub.com",
    );
    setHostChecked(true);
  }, []);
  useEffect(() => {
    if (callbackError) setError(callbackError);
  }, [callbackError]);
  // A password reset link that landed here (instead of /set-password) must
  // still ask for the new password, not just sign the member in.
  useEffect(() => {
    if (initialAuthCallbackType !== "recovery") return;
    // Keep token_hash/type (if the link carried them) so the page can verify it.
    const params = new URLSearchParams(window.location.search);
    if (tenantSlug) params.set("portal", tenantSlug);
    const query = params.toString();
    window.location.replace(`/set-password${query ? `?${query}` : ""}${window.location.hash}`);
  }, [tenantSlug]);
  useEffect(() => {
    const host = window.location.hostname.toLowerCase(),
      isDefault =
        host === "localhost" ||
        host === "app.rewashclub.com" ||
        host.endsWith(".chatgpt.site"),
      tenantKey = tenantSlug || (!isDefault ? host : "");
    if (!tenantKey) {
      setBrandChecked(true);
      return;
    }
    supabase
      .rpc("get_tenant_brand", { tenant_slug: tenantKey })
      .maybeSingle()
      .then(async ({ data, error }) => {
        if (data) {
          // Dates in the portal use the company's time zone.
          await supabase
            .rpc("get_company_time_zone", { p_organization_id: (data as TenantBrand).id })
            .then(
              ({ data: zone }) => setCompanyTimeZone(typeof zone === "string" ? zone : null),
              () => undefined,
            );
          setBrand(data as TenantBrand);
        }
        else
          setError(error?.message || "This company portal could not be found.");
        setBrandChecked(true);
      });
  }, [tenantSlug]);
  useTenantBrandDom(brand, Boolean(tenantSlug && brand.id));
  useEffect(() => {
    if (!session) {
      setMember(null);
      setChecked(false);
      return;
    }
    if (["admin", "technician"].includes(session.user.app_metadata?.role)) {
      setChecked(true);
      return;
    }
    if (tenantSlug && !brand.id) {
      // Unknown or old portal link: stop the spinner and show "not found".
      if (brandChecked) {
        setMember(null);
        setChecked(true);
      }
      return;
    }
    let query = supabase
      .from("members")
      .select("*,properties(*),memberships(*)")
      .ilike("email", likeExact(session.user.email || ""));
    if (brand.id) query = query.eq("organization_id", brand.id);
    // Without a company link, one email can be a customer of two companies.
    query.order("created_at").limit(10).then(async ({ data: rows }) => {
      const list = (rows || []) as any[];
      if (!brand.id && new Set(list.map((r) => r.organization_id)).size > 1) {
        const { data: portals } = await supabase.rpc("care_my_portals");
        if (Array.isArray(portals) && portals.length > 1) {
          setChoices(portals as { name: string; slug: string }[]);
          setChecked(true);
          return;
        }
      }
      const data = list.find((r) => r.auth_user_id === session.user.id) || list[0] || null;
      if (data && !data.auth_user_id) {
        const { data: claimed } = await supabase
          .from("members")
          .update({
            auth_user_id: session.user.id,
            updated_at: new Date().toISOString(),
          })
          .eq("id", data.id)
          .is("auth_user_id", null)
          .select("*,properties(*),memberships(*)")
          .maybeSingle();
        setMember(primaryFirst([(claimed || data) as any])[0] as MemberRecord);
      } else setMember(data ? (primaryFirst([data as any])[0] as MemberRecord) : null);
      setChecked(true);
    });
  }, [session, tenantSlug, brand.id, brandChecked]);
  useEffect(() => {
    if (tenantSlug || !member?.organization_id) return;
    supabase.rpc("get_my_tenant_slug").then(({ data }) => {
      if (data) window.location.replace(`/portal/${data}`);
    });
  }, [tenantSlug, member?.organization_id]);
  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const cleanEmail = email.trim();
    const { error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });
    if (error) setError("The email or password is incorrect.");
  };
  if (!hostChecked) return null;
  if (marketingHost) return <MarketingSite />;
  if (authLoading || !brandChecked || (session && !checked))
    return <Loading copy={`Preparing your ${brand.program_name} portal…`} />;
  if (!session)
    return (
      <Auth
        brand={brand}
        email={email}
        setEmail={setEmail}
        password={password}
        setPassword={setPassword}
        sent={sent}
        setSent={setSent}
        error={error}
        setError={setError}
        signIn={signIn}
        tenantSlug={tenantSlug}
      />
    );
  if (["admin", "technician"].includes(session.user.app_metadata?.role)) return <RedirectAdmin />;
  if (!member && choices.length > 1)
    return (
      <main className="ds-auth-state">
        <div className="ds-auth-card">
          <span className="ds-auth-tag">Pick a company</span>
          <h2>You&apos;re a customer of more than one company.</h2>
          <p className="ds-auth-sub">Choose which portal to open.</p>
          {choices.map((c) => (
            <a key={c.slug} className="ds-auth-submit" style={{ display: "block", textAlign: "center", marginTop: 10 }} href={`/portal/${encodeURIComponent(c.slug)}`}>
              {c.name}
            </a>
          ))}
          <button className="ds-auth-secondary" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </main>
    );
  if (!member)
    return (
      <NotInvited
        brand={brand}
        email={session.user.email || "this email"}
        signOut={() => supabase.auth.signOut()}
      />
    );
  if (member.status === "invited")
    return (
      <LiveMemberPortal
        brand={brand}
        member={member}
        session={session}
        onMemberChange={setMember}
        signOut={() => supabase.auth.signOut()}
      />
    );
  if (!portalOpen(member))
    return (
      <Inactive
        brand={brand}
        member={member}
        signOut={() => supabase.auth.signOut()}
      />
    );
  return (
    <LiveMemberPortal
      brand={brand}
      member={member}
      session={session}
      onMemberChange={setMember}
      signOut={() => supabase.auth.signOut()}
    />
  );
}

function Loading({ copy }: { copy: string }) {
  return (
    <div className="ds-auth-state ds-loading-screen" role="status">
      <span className="ds-spinner" />
      <p>{copy}</p>
    </div>
  );
}
function RedirectAdmin() {
  useEffect(() => {
    window.location.replace("/admin");
  }, []);
  return <Loading copy="Opening admin…" />;
}
function Auth({
  brand,
  email,
  setEmail,
  password,
  setPassword,
  sent,
  setSent,
  error,
  setError,
  signIn,
  tenantSlug,
}: any) {
  const support = brand.support_email || "support@rewashclub.com";
  const resetPassword = async () => {
    if (!email.trim()) return setError("Enter your email address first.");
    setError("");
    const returnTo = `${window.location.origin}/set-password?portal=${encodeURIComponent(tenantSlug || "")}`;
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: returnTo,
    });
    if (error) setError(error.message);
    else {
      setSent(true);
    }
  };
  const mark = brand.name.split(/\s+/).map((w: string) => w[0]).join("").slice(0, 2).toUpperCase();
  // app.rewashclub.com itself (and the iPhone app, which opens it) belongs to
  // no one company: everyone signs in here, staff and customers alike.
  const platform = !tenantSlug && !brand.id;
  return (
    <main className={platform ? "ds-auth rw-platform" : "ds-auth"}>
      <section className="ds-auth-side">
        <div className="ds-auth-brand">
          {platform ? (
            <img src="/icons/apple-touch-icon.png" alt="" />
          ) : brand.logo_url ? (
            <img src={brand.logo_url} alt="" />
          ) : (
            <b>{mark}</b>
          )}
          <span>
            <strong>{platform ? "ReWash Club" : brand.name}</strong>
            <small>{platform ? "Service plans, beautifully managed" : brand.program_name}</small>
          </span>
        </div>
        <div className="ds-auth-pitch">
          {platform ? (
            <>
              <h1>Your service plan, in one place.</h1>
              <p>Companies run plans, schedules and messages here. Their customers see visits, photos, touch-ups and agreements.</p>
            </>
          ) : (
            <>
              <h1>Your home, taken care of.</h1>
              <p>Your visits, photos, touch-ups, rewards and agreement, all in one place.</p>
            </>
          )}
        </div>
        <small className="ds-auth-fine">
          {platform ? "For companies on ReWash Club and their customers" : `For active ${brand.program_name} members`}
        </small>
      </section>
      <section className="ds-auth-main">
        <div className="ds-auth-card">
          <h2>{sent ? "Check your email" : "Sign in"}</h2>
          <p className="ds-auth-sub">
            {sent
              ? `We sent a password reset link to ${email}. Check your junk folder too.`
              : platform
                ? "Company teams and customers: use the email your account is under."
                : `Welcome back to ${brand.program_name}.`}
          </p>
          {!sent ? (
            <>
              <form onSubmit={signIn} className="ds-auth-form">
                <label htmlFor="member-email">Email</label>
                <input id="member-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
                <div className="ds-auth-row"><label htmlFor="member-password">Password</label><button className="ds-auth-link" type="button" onClick={resetPassword}>Forgot password?</button></div>
                <input id="member-password" type="password" required minLength={8} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" />
                <button className="ds-auth-submit">Sign in</button>
              </form>
            </>
          ) : (
            <button className="ds-auth-secondary" onClick={() => setSent(false)}>Use a different email</button>
          )}
          {error && <div className="ds-auth-error">{error}</div>}
          <div className="ds-auth-help">
            {platform ? (
              <>
                <b>Don&apos;t have an account yet?</b> Your service company sets it up when your plan starts.{" "}
                <a href={`mailto:${support}`}>Contact support</a>
              </>
            ) : (
              <>
                <b>Don&apos;t have an account yet?</b> Your {brand.program_name} team sets it up when your membership starts.{" "}
                <a href={`mailto:${support}`}>Contact support</a>
              </>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
function NotInvited({
  brand,
  email,
  signOut,
}: {
  brand: TenantBrand;
  email: string;
  signOut: () => void;
}) {
  const support = brand.support_email || "support@rewashclub.com";
  return (
    <main className="ds-auth-state">
      <div className="ds-auth-card">
        {brand.logo_url && <img className="ds-auth-logo" src={brand.logo_url} alt={brand.name} />}
        <span className="ds-auth-tag">No membership found</span>
        <h2>We couldn&apos;t find a {brand.program_name} membership for {email}.</h2>
        <p className="ds-auth-sub">Sign in with the email your {brand.program_name} team used when they set up your account.</p>
        <button className="ds-auth-submit" onClick={signOut}>Try a different email</button>
        <a className="ds-auth-secondary" href={`mailto:${support}`}>Contact support</a>
      </div>
    </main>
  );
}
function AgreementEnrollment({
  brand,
  member,
  refresh,
  signOut,
}: {
  brand: TenantBrand;
  member: MemberRecord;
  refresh: () => void;
  signOut: () => void;
}) {
  const toasts = useToasts();
  const agreementId =
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("agreement");
  return (
    <main className="agreement-enrollment">
      <header>
        <img
          src={brand.logo_url || "/rewash-club-logo.png"}
          alt={brand.name}
        />
        <div>
          <b>{brand.program_name} Enrollment</b>
          <small>Agreement required before activation</small>
        </div>
        <button onClick={signOut}>Sign out</button>
      </header>
      <section>
        <div className="enrollment-lock">
          <span>1</span>
          <b>Review agreement</b>
          <i>→</i>
          <span>2</span>
          <b>Accept terms</b>
          <i>→</i>
          <span>3</span>
          <b>Portal unlocks</b>
        </div>
        <MemberAgreements
          brand={brand}
          member={member}
          show={toasts.push}
          onAccepted={refresh}
          initialAgreementId={agreementId}
        />
      </section>
      <ToastStack toasts={toasts} />
    </main>
  );
}
function Inactive({
  brand,
  member,
  signOut,
}: {
  brand: TenantBrand;
  member: MemberRecord;
  signOut: () => void;
}) {
  const support = brand.support_email || "support@rewashclub.com";
  return (
    <main className="ds-auth-state">
      <div className="ds-auth-card">
        {brand.logo_url && <img className="ds-auth-logo" src={brand.logo_url} alt={brand.name} />}
        <span className="ds-auth-tag">Membership {closedReason(member)}</span>
        <h2>Your {brand.program_name} portal isn&apos;t available right now.</h2>
        <p className="ds-auth-sub">If you think your membership should be active, contact the {brand.program_name} team.</p>
        <a className="ds-auth-submit" href={`mailto:${support}`}>Contact support</a>
        <button className="ds-auth-secondary" onClick={signOut}>Sign out</button>
      </div>
    </main>
  );
}
