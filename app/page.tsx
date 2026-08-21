"use client";
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { useAuthSession } from "./use-auth-session";
import LiveMemberPortal from "./live-member-portal";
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
      .then(({ data, error }) => {
        if (data) setBrand(data as TenantBrand);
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
    if (session.user.app_metadata?.role === "admin") {
      setChecked(true);
      return;
    }
    if (tenantSlug && !brand.id) return;
    let query = supabase
      .from("members")
      .select("*,properties(*),memberships(*)")
      .eq("email", session.user.email || "");
    if (brand.id) query = query.eq("organization_id", brand.id);
    query.maybeSingle().then(async ({ data }) => {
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
        setMember((claimed || data) as MemberRecord);
      } else setMember(data as MemberRecord | null);
      setChecked(true);
    });
  }, [session, tenantSlug, brand.id]);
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
  if (session.user.app_metadata?.role === "admin") return <RedirectAdmin />;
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
  if (
    member.status !== "active" ||
    member.memberships?.[0]?.status !== "active"
  )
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
    <div className="portal-loading">
      <img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash" />
      <span />
      <p>{copy}</p>
    </div>
  );
}
function RedirectAdmin() {
  useEffect(() => {
    window.location.replace("/admin");
  }, []);
  return <Loading copy="Opening CARE Admin…" />;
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
  return (
    <main className="auth-page">
      <section className="auth-brand">
        <img
          src={brand.logo_url || "/kidds-prowash-logo.png"}
          alt={brand.name}
        />
        <div>
          <small>{brand.program_name.toUpperCase()} MEMBER PORTAL</small>
          <h1>
            Your home,
            <br />
            taken care of.
          </h1>
          <p>
            Visits, service photos, touch-ups, rewards, and your complete{" "}
            {brand.program_name} history—all in one secure place.
          </p>
        </div>
        <span>
          ✓ Available exclusively to active {brand.program_name} members
        </span>
      </section>
      <section className="auth-card">
        <div>
          <p className="eyebrow">SECURE MEMBER ACCESS</p>
          <h2>
            {sent ? "Check your email" : `Welcome to ${brand.program_name}`}
          </h2>
          <p>
            {sent
              ? `We sent a password reset email to ${email}. Check your junk folder too.`
              : "Sign in with your email and password."}
          </p>
        </div>
        {!sent ? (
          <>
            <form onSubmit={signIn}>
              <label htmlFor="member-email">Email address</label>
              <input
                id="member-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
              <label htmlFor="member-password">Password</label>
              <input
                id="member-password"
                type="password"
                required
                minLength={8}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Your password"
              />
              <button>Sign in →</button>
            </form>
            <div className="auth-methods">
              <button
                className="text-button"
                type="button"
                onClick={resetPassword}
              >
                Forgot password?
              </button>
            </div>
          </>
        ) : (
          <button className="text-button" onClick={() => setSent(false)}>
            Use a different email
          </button>
        )}
        {error && <div className="auth-error">{error}</div>}
        <div className="auth-help">
          <b>Not invited yet?</b>
          <span>
            Your {brand.program_name} team creates your account when membership
            begins.
          </span>
          <a href={`mailto:${support}`}>Contact {brand.program_name} support</a>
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
    <main className="not-invited">
      <img src={brand.logo_url || "/kidds-prowash-logo.png"} alt={brand.name} />
      <span>MEMBERSHIP INVITATION NEEDED</span>
      <h1>
        We couldn’t find a {brand.program_name} membership for {email}.
      </h1>
      <p>
        Use the email address your {brand.program_name} team entered when
        creating your profile.
      </p>
      <a href={`mailto:${support}`}>Contact {brand.program_name} support</a>
      <button onClick={signOut}>Try a different email</button>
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
  const [message, setMessage] = useState("");
  const agreementId =
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("agreement");
  return (
    <main className="agreement-enrollment">
      <header>
        <img
          src={brand.logo_url || "/kidds-prowash-logo.png"}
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
        {message && <div className="live-toast">✓ {message}</div>}
        <MemberAgreements
          brand={brand}
          member={member}
          show={setMessage}
          onAccepted={refresh}
          initialAgreementId={agreementId}
        />
      </section>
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
    <main className="not-invited">
      <img src={brand.logo_url || "/kidds-prowash-logo.png"} alt={brand.name} />
      <span>MEMBERSHIP {member.status.toUpperCase()}</span>
      <h1>Your {brand.program_name} portal is currently unavailable.</h1>
      <p>
        Contact the {brand.program_name} team if you believe your membership
        should be active.
      </p>
      <a href={`mailto:${support}`}>Contact {brand.program_name} support</a>
      <button onClick={signOut}>Sign out</button>
    </main>
  );
}
