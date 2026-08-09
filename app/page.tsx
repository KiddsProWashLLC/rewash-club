"use client";

import { useEffect, useState } from "react";
import { createClient, type Session } from "@supabase/supabase-js";
import AdminWorkspace from "./admin-workspace";

const supabase = createClient("https://fnanozxzisjryotyntwl.supabase.co", "sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg");

type MemberRecord = { id: string; email: string; first_name: string; last_name: string; phone: string | null; member_number: string; onboarding_complete: boolean; notification_email: boolean; properties?: Array<{ id: string; address_line1: string; city: string; state: string; postal_code: string; square_feet: number | null; home_health: number | null }>; memberships?: Array<{ plan_name: string; status: string; started_on: string; referrals_verified: number; free_months_earned: number; savings_year_cents: number }> };

const nav = [
  ["Dashboard", "⌂"], ["Visits", "⌁"], ["Photos", "▧"],
  ["Touch-Ups", "✦"], ["My Home", "◇"], ["Rewards", "☆"],
];

const services = [
  ["House washing", "Exterior windows and awnings included", "⌂"],
  ["Inside gutter cleaning", "Clear, flowing, and inspected", "∪"],
  ["Gutter brightening", "Black streak removal", "✧"],
  ["Protective coating", "Paint and sealant protection", "✦"],
  ["Exterior floor wash", "Driveway, walks, and porches", "▱"],
  ["Weeds + garbage cans", "Quarterly property refresh", "✓"],
];

const quarters = [
  { quarter: "Q1", months: "Jan – Mar", season: "Winter Reset", state: "complete", services: ["Gutter brightening", "Inside gutter cleaning", "House washing", "Protective coating", "Exterior floor wash", "Weed removal", "Garbage cans"] },
  { quarter: "Q2", months: "Apr – Jun", season: "Outdoor Living Refresh", state: "complete", services: ["Screened porch / decks", "Exterior floor wash", "Weed removal", "Garbage cans", "Walls / fence cleaning", "Outdoor upholstery"] },
  { quarter: "Q3", months: "Jul – Sep", season: "Home Exterior Refresh", state: "next", services: ["Gutter brightening", "Inside gutter cleaning", "House washing", "Protective coating", "Exterior floor wash", "Weed removal", "Garbage cans"] },
  { quarter: "Q4", months: "Oct – Dec", season: "Roof & Property Care", state: "upcoming", services: ["Roof softwash", "Roof preservation", "Exterior floor wash", "Weed removal", "Garbage cans"] },
];

const visitRecords = [
  { id: "q3", quarter: "Q3", date: "SEP 18", year: "2026", title: "Home Exterior Refresh", timing: "8–10 AM", status: "Confirmed", technician: "To be assigned", services: ["House washing", "Inside gutter cleaning", "Gutter brightening", "Protective coating", "Exterior floor wash", "Weed removal", "Garbage can cleaning"], note: "We’ll send a reminder two weeks before your visit. You don’t need to be home—just make sure gates are unlocked and outdoor furniture is accessible." },
  { id: "q4", quarter: "Q4", date: "DEC 10", year: "2026", title: "Roof & Property Care", timing: "Arrival window coming soon", status: "Scheduled", technician: "To be assigned", services: ["Roof softwash", "Roof preservation", "Exterior floor wash", "Weed removal", "Garbage can cleaning"], note: "Your roof-focused annual visit. Timing may adjust based on weather conditions." },
  { id: "q2", quarter: "Q2", date: "JUN 12", year: "2026", title: "Outdoor Living Refresh", timing: "9:02–11:18 AM", status: "Completed", technician: "Marcus T.", services: ["Screened porch and decks", "Exterior floor wash", "Walls and fence cleaning", "Outdoor upholstery", "Weed removal", "Garbage can cleaning"], note: "The screened porch, rear patio, and outdoor furniture cleaned up beautifully. Light oxidation remains on two west-facing fence panels; no immediate action is needed." },
  { id: "q1", quarter: "Q1", date: "MAR 14", year: "2026", title: "Winter Reset", timing: "8:41–11:06 AM", status: "Completed", technician: "Evan R.", services: ["House washing", "Inside gutter cleaning", "Gutter brightening", "Protective coating", "Exterior floor wash", "Weed removal", "Garbage can cleaning"], note: "Full winter buildup removed. Gutter flow tested at all four downspouts and protective coating reapplied to painted exterior surfaces." },
];

export default function Home() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authEmail, setAuthEmail] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [authError, setAuthError] = useState("");
  const [member, setMember] = useState<MemberRecord | null>(null);
  const [memberChecked, setMemberChecked] = useState(false);
  const [active, setActive] = useState("Dashboard");
  const [notices, setNotices] = useState(2);
  const [toast, setToast] = useState("");
  const [visitTab, setVisitTab] = useState("Upcoming");
  const [selectedVisit, setSelectedVisit] = useState<string | null>(null);
  const [photoFilter, setPhotoFilter] = useState("All");
  const [compareAt, setCompareAt] = useState(50);
  const [lightbox, setLightbox] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [conciergeOpen, setConciergeOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const isAdmin = session?.user.app_metadata?.role === "admin";

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setAuthLoading(false); });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => { setSession(nextSession); setAuthLoading(false); });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setMember(null); setMemberChecked(false); return; }
    if (session.user.app_metadata?.role === "admin") { setMember(null); setMemberChecked(true); return; }
    supabase.from("members").select("*, properties(*), memberships(*)").eq("email", session.user.email || "").maybeSingle().then(({ data }) => { setMember(data as MemberRecord | null); setMemberChecked(true); });
  }, [session]);

  const requestCode = async (event: React.FormEvent) => {
    event.preventDefault(); setAuthError("");
    const { error } = await supabase.auth.signInWithOtp({ email: authEmail.trim(), options: { shouldCreateUser: true, emailRedirectTo: window.location.origin } });
    if (error) setAuthError(error.message); else setCodeSent(true);
  };

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  };
  const navigate = (page: string, visitId?: string) => {
    setActive(page);
    setSelectedVisit(visitId || null);
    setNotificationsOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const openConcierge = () => { setNotificationsOpen(false); setConciergeOpen(true); };
  const sendMessage = (event: React.FormEvent) => {
    event.preventDefault();
    if (!message.trim()) return;
    setMessages(items => [...items, message.trim()]);
    if (member && session) void supabase.from("messages").insert({ member_id: member.id, sender_type: "member", sender_auth_user_id: session.user.id, body: message.trim() });
    setMessage("");
    showToast("Message sent to your CARE team.");
  };

  if (authLoading || (session && !memberChecked)) return <div className="portal-loading"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><span/><p>Preparing your CARE portal…</p></div>;
  if (!session) return <AuthScreen email={authEmail} setEmail={setAuthEmail} codeSent={codeSent} error={authError} requestLink={requestCode} />;
  if (isAdmin) return <AdminOnlyShell email={session.user.email || "CARE Admin"} showToast={showToast} toast={toast} signOut={() => supabase.auth.signOut()} />;
  if (!member) return <NotInvited email={session.user.email || "this email"} signOut={() => supabase.auth.signOut()} />;

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-logo" src="/kidds-prowash-logo.png" alt="Kidd’s ProWash" />
          <span><strong>CARE</strong><small>MEMBER PORTAL</small></span>
        </div>
        <div className="nav-label">YOUR CARE</div>
        <nav aria-label="Primary navigation">
          {nav.map(([label, icon]) => (
            <button key={label} className={active === label ? "nav-item active" : "nav-item"} onClick={() => navigate(label)}>
              <span>{icon}</span>{label}{label === "Touch-Ups" && <i>1</i>}
            </button>
          ))}
          {isAdmin && <button className={active === "Admin" ? "nav-item active admin-link" : "nav-item admin-link"} onClick={() => navigate("Admin")}><span>⚙</span>CARE Admin<i>STAFF</i></button>}
        </nav>
        <div className="sidebar-bottom">
          <button className="concierge" onClick={openConcierge}>
            <span className="concierge-icon">◌</span>
            <span><strong>CARE Concierge</strong><small>We’re here when you need us</small></span>
          </button>
          <div className="profile-mini">
            <div className="avatar">CK</div>
            <span><strong>{member.first_name} {member.last_name}</strong><small>Member #{member.member_number}</small></span>
            <button aria-label="Open profile" onClick={() => navigate("Profile")}>•••</button>
          </div>
        </div>
      </aside>

      <section className="content">
        <header className="topbar">
          <div className="mobile-brand"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash" /><strong>CARE <em>MEMBER</em></strong></div>
          <div className="top-actions">
            <button className="icon-btn" aria-label="Notifications" aria-expanded={notificationsOpen} onClick={() => { setNotificationsOpen(value => !value); setNotices(0); }}>♢{notices > 0 && <b>{notices}</b>}</button>
            <div className="avatar desktop-avatar">CK</div>
          </div>
        </header>

        <div className="page">
          {active === "Visits" ? (
            selectedVisit ? <VisitDetail visit={visitRecords.find(v => v.id === selectedVisit)!} onBack={() => setSelectedVisit(null)} onPhotos={() => navigate("Photos")} onMessage={openConcierge} /> : <VisitsView tab={visitTab} setTab={setVisitTab} onOpen={setSelectedVisit} />
          ) : active === "Photos" ? (
            <PhotosView filter={photoFilter} setFilter={setPhotoFilter} compareAt={compareAt} setCompareAt={setCompareAt} openPhoto={() => setLightbox(true)} />
          ) : active === "Touch-Ups" ? (
            <TouchUpsView showToast={showToast} member={member} />
          ) : active === "My Home" ? (
            <MyHomeView showToast={showToast} navigate={navigate} />
          ) : active === "Rewards" ? (
            <RewardsView showToast={showToast} />
          ) : active === "Profile" ? (
            <ProfileView member={member} onSaved={setMember} showToast={showToast} signOut={() => supabase.auth.signOut()} />
          ) : active === "Admin" && isAdmin ? (
            <AdminWorkspace showToast={showToast} />
          ) : (
          <>
          <div className="welcome-row">
            <div>
              <p className="eyebrow">SUNDAY, AUGUST 9</p>
              <h1>Good morning, Chase <span>👋</span></h1>
              <p className="lede">Your home is protected by CARE.</p>
            </div>
            <div className="protected-pill"><span>✓</span> HOME PROTECTED</div>
          </div>

          <section className="hero-grid">
            <article className="visit-card">
              <div className="visit-head">
                <div><p className="eyebrow gold">QUARTER 3 · NEXT CARE VISIT</p><h2>Home Exterior Refresh</h2><p className="date">September 18, 2026 <span>• 8–10 AM</span></p></div>
                <span className="status">CONFIRMED</span>
              </div>
              <div className="steps" aria-label="Visit status">
                {["Scheduled", "Confirmed", "On the way", "Completed"].map((step, i) => <div className={i < 2 ? "step done" : "step"} key={step}><i>{i < 2 ? "✓" : i + 1}</i><span>{step}</span></div>)}
              </div>
              <div className="included">
                <p>WHAT’S INCLUDED</p>
                <div>{services.map(([title,,icon]) => <span key={title}><b>{icon}</b>{title}</span>)}</div>
              </div>
              <button className="primary" onClick={() => { setActive("Visits"); setSelectedVisit("q3"); }}>View upcoming visit <span>→</span></button>
            </article>

            <article className="member-card">
              <div className="member-shine" />
              <div className="member-top"><img className="card-logo" src="/kidds-prowash-logo.png" alt="" /><span className="member-label">CARE MEMBER</span></div>
              <div className="member-copy"><small>THE KIDD’S STANDARD</small><h2>Your home,<br/>taken care of.</h2></div>
              <div className="member-meta"><span><small>MEMBER</small><strong>Chase Kidd</strong></span><span><small>MEMBER NO.</small><strong>#0047</strong></span><span><small>SINCE</small><strong>May 2026</strong></span></div>
            </article>
          </section>

          <section className="care-plan">
            <div className="plan-heading">
              <div><p className="eyebrow">YOUR 2026 CARE PLAN</p><h2>Four cleanings. One protected home.</h2><p>Each quarter has its own cleaning checklist, built around what your property needs that season.</p></div>
              <div className="plan-progress"><strong>2</strong><span>of 4 visits<br/>complete</span></div>
            </div>
            <div className="quarter-grid">
              {quarters.map((item) => (
                <article key={item.quarter} className={`quarter-card ${item.state}`}>
                  <div className="quarter-top">
                    <span className="quarter-badge">{item.quarter}</span>
                    <span className="quarter-state">{item.state === "complete" ? "✓ COMPLETE" : item.state === "next" ? "NEXT VISIT" : "UPCOMING"}</span>
                  </div>
                  <small>{item.months}</small><h3>{item.season}</h3>
                  <div className="quarter-services">{item.services.map(service => <span key={service}><i>✓</i>{service}</span>)}</div>
                  <button onClick={() => navigate("Visits", item.quarter.toLowerCase())}>View quarter details <span>→</span></button>
                </article>
              ))}
            </div>
            <div className="member-perks"><span>✦</span><p><strong>Included between visits:</strong> monthly touch-ups, debris removal, and pollen removal by request.</p><button onClick={() => navigate("Touch-Ups")}>Use a member benefit</button></div>
          </section>

          <section className="section-heading"><div><p className="eyebrow">YOUR HOME AT A GLANCE</p><h2>Everything looks great.</h2></div><button onClick={() => setActive("My Home")}>View home details →</button></section>

          <section className="insight-grid">
            <article className="health-card">
              <div className="score-ring"><div><strong>92</strong><span>/ 100</span></div></div>
              <div className="health-copy"><span className="excellent">EXCELLENT</span><h3>Your home is in great shape.</h3><p>Up 6 points since your spring visit. We’ll keep an eye on the rear retaining wall.</p><div className="metric-row"><span><i className="dot great"/>Siding <b>Excellent</b></span><span><i className="dot good"/>Gutters <b>Good</b></span><span><i className="dot great"/>Windows <b>Excellent</b></span></div></div>
            </article>

            <article className="value-card">
              <div className="card-title"><div className="round-icon">$</div><div><p className="eyebrow">YOUR CARE VALUE</p><h3>Membership that pays off.</h3></div></div>
              <div className="value-number"><strong>$840</strong><span>saved this year</span></div>
              <div className="value-bar"><i style={{width:"74%"}} /></div>
              <div className="value-stats"><span><small>REGULAR VALUE</small><b>$3,240</b></span><span><small>YOUR CARE COST</small><b>$2,400</b></span><span><small>LIFETIME SAVINGS</small><b>$2,175</b></span></div>
            </article>

            <article className="reward-card">
              <div className="reward-icon">★</div><p className="eyebrow">CARE REWARDS</p><h3>Two free months earned.</h3><p>Every successful referral gives you <strong>one free month of CARE.</strong></p>
              <div className="referral-track"><i/><i/><i className="empty"/></div>
              <div className="referral-label"><span>2 verified referrals</span><b>$480 value</b></div>
              <button onClick={() => setActive("Rewards")}>View CARE Rewards <span>→</span></button>
            </article>
          </section>

          <section className="lower-grid">
            <article className="touch-card">
              <span className="sparkles">✦</span><div><p className="eyebrow">MEMBER PRIORITY</p><h2>Need a quick touch-up?</h2><p>Priority help between scheduled visits—it’s one of the perks of CARE.</p></div><button onClick={() => navigate("Touch-Ups")}>Request a touch-up</button>
            </article>
            <article className="watch-card"><div className="watch-icon">⌁</div><div><p className="eyebrow">THINGS WE’RE WATCHING</p><h3>Rear retaining wall</h3><p>Minor organic growth is beginning. No action needed—we’ll check it again in September.</p></div><span>MONITORING</span></article>
          </section>

          <footer><span>Protected by Kidd’s ProWash CARE</span><span>Questions? <button onClick={openConcierge}>Message your concierge</button></span></footer>
          </>
          )}
        </div>
      </section>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {nav.slice(0,5).map(([label, icon]) => <button key={label} onClick={() => navigate(label)} className={active === label ? "active" : ""}><span>{icon}</span>{label === "Touch-Ups" ? "Touch-up" : label}</button>)}
      </nav>
      {notificationsOpen && <><button className="panel-backdrop" aria-label="Close notifications" onClick={() => setNotificationsOpen(false)}/><aside className="notification-panel" aria-label="Notifications"><div className="panel-head"><div><small>CARE UPDATES</small><h2>Notifications</h2></div><button onClick={() => setNotificationsOpen(false)}>×</button></div><button className="notice-item" onClick={() => navigate("Visits", "q3")}><i>✓</i><span><b>Your Q3 visit is confirmed</b><small>September 18 · 8–10 AM</small></span><em>→</em></button><button className="notice-item" onClick={() => navigate("Touch-Ups")}><i>✦</i><span><b>Your touch-up was approved</b><small>We’re finding the best service time.</small></span><em>→</em></button><button className="notice-item" onClick={() => navigate("Photos")}><i>▧</i><span><b>Q2 photos are ready</b><small>See 14 before-and-after photos.</small></span><em>→</em></button></aside></>}
      {conciergeOpen && <><button className="panel-backdrop" aria-label="Close concierge" onClick={() => setConciergeOpen(false)}/><aside className="concierge-panel" aria-label="CARE Concierge"><div className="panel-head"><div><small>MEMBER SUPPORT</small><h2>CARE Concierge</h2></div><button onClick={() => setConciergeOpen(false)}>×</button></div><div className="concierge-status"><i/><span><b>Your CARE team</b><small>Usually replies within a few minutes</small></span></div><div className="message-thread"><div className="team-message">Hi Chase! How can we help take care of your home today?<small>CARE Team · 9:41 AM</small></div>{messages.map((item,index) => <div className="member-message" key={index}>{item}<small>Sent now</small></div>)}</div><div className="quick-messages"><button onClick={() => setMessage("I have a question about my next visit.")}>Next visit</button><button onClick={() => setMessage("Can you help with a touch-up?")}>Touch-up</button><button onClick={() => setMessage("I have a billing question.")}>Billing</button></div><form className="message-form" onSubmit={sendMessage}><textarea aria-label="Message your CARE team" value={message} onChange={event => setMessage(event.target.value)} placeholder="Write a message…" rows={3}/><button disabled={!message.trim()}>Send message →</button></form></aside></>}
      {toast && <div className="toast"><span>✓</span>{toast}</div>}
      {lightbox && <div className="photo-lightbox" role="dialog" aria-modal="true" aria-label="Enlarged service photo" onClick={() => setLightbox(false)}><button aria-label="Close photo">×</button><img src="/care-before-after.png" alt="Before and after house washing comparison"/><div><strong>Rear patio & siding</strong><span>Q2 Outdoor Living Refresh · June 12, 2026</span></div></div>}
    </main>
  );
}

function AdminOnlyShell({email,showToast,toast,signOut}:{email:string;showToast:(message:string)=>void;toast:string;signOut:()=>void}) {
  return <main className="app-shell"><aside className="sidebar"><div className="brand"><img className="brand-logo" src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><span><strong>CARE</strong><small>ADMIN PORTAL</small></span></div><div className="nav-label">OPERATIONS</div><nav><button className="nav-item active admin-link"><span>⚙</span>CARE Admin<i>STAFF</i></button></nav><div className="sidebar-bottom"><div className="profile-mini"><div className="avatar">KP</div><span><strong>Kidd’s ProWash</strong><small>{email}</small></span><button aria-label="Sign out" onClick={signOut}>↪</button></div></div></aside><section className="content"><header className="topbar"><div className="mobile-brand"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><strong>CARE <em>ADMIN</em></strong></div><div className="top-actions"><button className="text-button" onClick={signOut}>Sign out</button><div className="avatar desktop-avatar">KP</div></div></header><div className="page"><AdminWorkspace showToast={showToast}/></div></section>{toast&&<div className="toast"><span>✓</span>{toast}</div>}</main>;
}

function AuthScreen({ email, setEmail, codeSent, error, requestLink }: { email: string; setEmail: (value: string) => void; codeSent: boolean; error: string; requestLink: (event: React.FormEvent) => void }) {
  return <main className="auth-page"><section className="auth-brand"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><div><small>CARE MEMBER PORTAL</small><h1>Your home,<br/>taken care of.</h1><p>Visits, service photos, touch-ups, rewards, and your complete CARE history—all in one secure place.</p></div><span>✓ Available exclusively to active CARE members</span></section><section className="auth-card"><div><p className="eyebrow">SECURE MEMBER ACCESS</p><h2>{codeSent ? "Check your email" : "Welcome to CARE"}</h2><p>{codeSent ? `We sent a secure, one-time sign-in link to ${email}. Click it to open your CARE portal.` : "Enter the email address connected to your CARE membership."}</p></div>{!codeSent ? <form onSubmit={requestLink}><label htmlFor="member-email">Email address</label><input id="member-email" type="email" required autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com"/><button>Send secure sign-in link →</button></form> : <form onSubmit={requestLink}><button>Send the link again</button><button type="button" className="text-button" onClick={() => window.location.reload()}>Use a different email</button></form>}{error && <div className="auth-error">{error}</div>}<div className="auth-help"><b>Not invited yet?</b><span>Your Kidd’s ProWash CARE team creates your account when membership begins.</span><a href="mailto:kiddsprowash@gmail.com">Contact CARE support</a></div></section></main>;
}

function NotInvited({ email, signOut }: { email: string; signOut: () => void }) {
  return <main className="not-invited"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><span>MEMBERSHIP INVITATION NEEDED</span><h1>We couldn’t find a CARE membership for {email}.</h1><p>Make sure you used the email address provided to Kidd’s ProWash, or contact the CARE team to have your profile created.</p><a href="mailto:kiddsprowash@gmail.com">Contact CARE support</a><button onClick={signOut}>Try a different email</button></main>;
}

function ProfileView({ member, onSaved, showToast, signOut }: { member: MemberRecord; onSaved: (member: MemberRecord) => void; showToast: (message: string) => void; signOut: () => void }) {
  const [firstName,setFirstName]=useState(member.first_name); const [lastName,setLastName]=useState(member.last_name); const [phone,setPhone]=useState(member.phone || ""); const [emailNotices,setEmailNotices]=useState(member.notification_email); const [saving,setSaving]=useState(false);
  const save=async(event:React.FormEvent)=>{event.preventDefault();setSaving(true);const {data,error}=await supabase.from("members").update({first_name:firstName.trim(),last_name:lastName.trim(),phone:phone.trim()||null,notification_email:emailNotices,onboarding_complete:true,updated_at:new Date().toISOString()}).eq("id",member.id).select("*, properties(*), memberships(*)").single();setSaving(false);if(error)showToast("We couldn’t save your profile. Please try again.");else{onSaved(data as MemberRecord);showToast("Your profile was saved.");}};
  const property=member.properties?.[0]; const membership=member.memberships?.[0];
  return <section className="profile-page"><div className="page-title-row"><div><p className="eyebrow">MEMBER ACCOUNT</p><h1>Profile & preferences</h1><p>Keep your contact and property access information current.</p></div><span className="year-pill">MEMBER #{member.member_number}</span></div><div className="profile-grid"><form className="profile-form" onSubmit={save}><div className="profile-head"><div className="avatar">{firstName[0]}{lastName[0]}</div><div><h2>{member.first_name} {member.last_name}</h2><span>{membership?.plan_name || "CARE Member"} · {membership?.status || "active"}</span></div></div><div className="profile-fields"><label>First name<input required value={firstName} onChange={e=>setFirstName(e.target.value)}/></label><label>Last name<input required value={lastName} onChange={e=>setLastName(e.target.value)}/></label><label>Email address<input value={member.email} disabled/><small>Contact CARE support to change your sign-in email.</small></label><label>Mobile phone<input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="(706) 555-0123"/></label></div><label className="preference-toggle"><span><b>Email notifications</b><small>Visit reminders, touch-up updates, messages, and photo alerts</small></span><input type="checkbox" checked={emailNotices} onChange={e=>setEmailNotices(e.target.checked)}/></label><button className="primary" disabled={saving}>{saving ? "Saving…" : "Save profile"}</button></form><aside className="profile-side"><article><p className="eyebrow">PRIMARY PROPERTY</p><h3>{property?.address_line1 || "Property address"}</h3><p>{property ? `${property.city}, ${property.state} ${property.postal_code}` : "Your CARE property"}</p><span>✓ Protected by CARE</span></article><article><p className="eyebrow">ACCOUNT SECURITY</p><h3>Passwordless protection</h3><p>You sign in with a one-time email code. There’s no password to remember or expose.</p><button onClick={signOut}>Sign out securely</button></article></aside></div></section>;
}

function AdminView({showToast}:{showToast:(message:string)=>void}){
  const [members,setMembers]=useState<Array<any>>([]); const [touchups,setTouchups]=useState<Array<any>>([]); const [loading,setLoading]=useState(true); const [adding,setAdding]=useState(false); const [form,setForm]=useState({first_name:"",last_name:"",email:"",phone:"",address:"",city:"Dacula",state:"Georgia",zip:"30019"});
  const load=async()=>{const [{data:m},{data:t}]=await Promise.all([supabase.from("members").select("*, properties(address_line1,city,state), memberships(plan_name,status)").order("created_at",{ascending:false}),supabase.from("touchup_requests").select("*, members(first_name,last_name), properties(address_line1)").order("created_at",{ascending:false})]);setMembers(m||[]);setTouchups(t||[]);setLoading(false);};
  useEffect(()=>{void load();},[]);
  const createMember=async(e:React.FormEvent)=>{e.preventDefault();const number=String(48+members.length).padStart(4,"0");const {data:m,error}=await supabase.from("members").insert({email:form.email.trim().toLowerCase(),first_name:form.first_name.trim(),last_name:form.last_name.trim(),phone:form.phone||null,member_number:number,status:"invited"}).select().single();if(error){showToast(error.message.includes("unique")?"That member already exists.":"Member could not be created.");return;}const {data:p}=await supabase.from("properties").insert({member_id:m.id,address_line1:form.address,city:form.city,state:form.state,postal_code:form.zip,is_primary:true}).select().single();if(p)await supabase.from("memberships").insert({member_id:m.id,property_id:p.id,plan_name:"Signature CARE",status:"active",started_on:new Date().toISOString().slice(0,10),current_year:new Date().getFullYear()});setAdding(false);setForm({first_name:"",last_name:"",email:"",phone:"",address:"",city:"Dacula",state:"Georgia",zip:"30019"});showToast("Member created and ready for invitation.");void load();};
  const updateTouchup=async(id:string,status:string)=>{await supabase.from("touchup_requests").update({status,updated_at:new Date().toISOString()}).eq("id",id);showToast(`Touch-up marked ${status}.`);void load();};
  return <section className="admin-page"><div className="page-title-row"><div><p className="eyebrow">KIDD’S PROWASH OPERATIONS</p><h1>CARE Admin</h1><p>Manage members and keep every home’s CARE plan moving.</p></div><button className="primary" onClick={()=>setAdding(true)}>+ Add member</button></div><div className="admin-stats"><article><small>ACTIVE MEMBERS</small><b>{members.filter(m=>m.status==="active").length}</b><span>CARE households</span></article><article><small>OPEN TOUCH-UPS</small><b>{touchups.filter(t=>t.status!=="completed").length}</b><span>Need attention</span></article><article><small>UPCOMING VISITS</small><b>2</b><span>Next 90 days</span></article><article><small>UNREAD MESSAGES</small><b>1</b><span>CARE Concierge</span></article></div>{adding&&<form className="admin-member-form" onSubmit={createMember}><div><p className="eyebrow">NEW CARE MEMBER</p><h2>Create member profile</h2></div><div className="admin-form-grid"><input required placeholder="First name" value={form.first_name} onChange={e=>setForm({...form,first_name:e.target.value})}/><input required placeholder="Last name" value={form.last_name} onChange={e=>setForm({...form,last_name:e.target.value})}/><input required type="email" placeholder="Email address" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/><input placeholder="Phone" value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})}/><input required className="wide" placeholder="Property address" value={form.address} onChange={e=>setForm({...form,address:e.target.value})}/><input required placeholder="City" value={form.city} onChange={e=>setForm({...form,city:e.target.value})}/><input required placeholder="State" value={form.state} onChange={e=>setForm({...form,state:e.target.value})}/><input required placeholder="ZIP" value={form.zip} onChange={e=>setForm({...form,zip:e.target.value})}/></div><div><button type="button" onClick={()=>setAdding(false)}>Cancel</button><button className="primary">Create member</button></div></form>}<div className="admin-grid"><article className="admin-table"><div className="admin-section-head"><div><p className="eyebrow">MEMBERS</p><h2>CARE households</h2></div><span>{members.length} total</span></div>{loading?<p>Loading members…</p>:members.map(m=><div className="admin-row" key={m.id}><div className="avatar">{m.first_name[0]}{m.last_name[0]}</div><span><b>{m.first_name} {m.last_name}</b><small>{m.email} · #{m.member_number}</small></span><em>{m.status}</em><button onClick={()=>showToast("Member workspace is ready for the next admin step.")}>Manage →</button></div>)}</article><article className="admin-table"><div className="admin-section-head"><div><p className="eyebrow">TOUCH-UPS</p><h2>Priority queue</h2></div><span>{touchups.length} requests</span></div>{touchups.map(t=><div className="admin-touch" key={t.id}><span><b>{t.issue_type}</b><small>{t.members?.first_name} {t.members?.last_name} · {t.properties?.address_line1}</small></span><em>{t.status}</em>{t.status!=="completed"&&<button onClick={()=>updateTouchup(t.id,t.status==="received"?"approved":"completed")}>{t.status==="received"?"Approve":"Complete"}</button>}</div>)}</article></div></section>;
}

function VisitsView({ tab, setTab, onOpen }: { tab: string; setTab: (tab: string) => void; onOpen: (id: string) => void }) {
  const records = visitRecords.filter(v => tab === "Upcoming" ? v.status !== "Completed" : v.status === "Completed");
  return <section className="visits-page">
    <div className="page-title-row"><div><p className="eyebrow">YOUR CARE SCHEDULE</p><h1>Visits</h1><p>Every quarter, your home gets exactly the care it needs.</p></div><span className="year-pill">2026 CARE PLAN</span></div>
    <div className="visit-tabs">{["Upcoming", "Completed"].map(label => <button key={label} className={tab === label ? "active" : ""} onClick={() => setTab(label)}>{label}<span>{label === "Upcoming" ? 2 : 2}</span></button>)}</div>
    {tab === "Upcoming" && <div className="schedule-banner"><div className="schedule-orbit">3<span>/4</span></div><div><small>NEXT UP</small><h2>Quarter 3 is confirmed.</h2><p>Your Home Exterior Refresh is scheduled for September 18.</p></div><span className="schedule-check">✓</span></div>}
    <div className="visit-list">{records.map((visit, index) => <article className={`visit-row ${visit.status.toLowerCase()}`} key={visit.id}>
      <div className="visit-date-block"><strong>{visit.date.split(" ")[1]}</strong><span>{visit.date.split(" ")[0]}</span><small>{visit.year}</small></div>
      <div className="visit-row-main"><div className="visit-row-heading"><div><span className="quarter-tag">{visit.quarter}</span><h2>{visit.title}</h2></div><span className={`visit-status ${visit.status.toLowerCase()}`}>{visit.status === "Completed" ? "✓ " : ""}{visit.status}</span></div>
      <div className="visit-facts"><span>◷ <b>{visit.timing}</b></span><span>♙ <b>{visit.technician}</b></span></div>
      <div className="service-chips">{visit.services.slice(0,5).map(service => <span key={service}>✓ {service}</span>)}{visit.services.length > 5 && <span>+{visit.services.length - 5} more</span>}</div>
      <div className="visit-row-foot"><p>{visit.status === "Completed" ? "Your property service report and photos are ready." : visit.note}</p><button onClick={() => onOpen(visit.id)}>{visit.status === "Completed" ? "View service report" : "View visit details"} →</button></div></div>
      {index === 0 && tab === "Upcoming" && <div className="next-ribbon">NEXT VISIT</div>}
    </article>)}</div>
  </section>;
}

function VisitDetail({ visit, onBack, onPhotos, onMessage }: { visit: typeof visitRecords[number]; onBack: () => void; onPhotos: () => void; onMessage: () => void }) {
  const completed = visit.status === "Completed";
  return <section className="detail-page">
    <button className="back-link" onClick={onBack}>← Back to visits</button>
    <article className={completed ? "report-hero complete" : "report-hero"}>
      <div><p className="eyebrow">{visit.quarter} CARE VISIT · {visit.year}</p><h1>{completed ? "Another CARE visit complete 🎉" : visit.title}</h1><p>{completed ? `Your ${visit.title.toLowerCase()} is complete. Here’s everything we took care of.` : "Your visit is confirmed. We’ll keep you updated as service day approaches."}</p></div>
      <div className="report-date"><span>{visit.date.split(" ")[0]}</span><strong>{visit.date.split(" ")[1]}</strong><small>{visit.year}</small></div>
    </article>
    <div className="report-meta"><span><small>STATUS</small><b className={completed ? "done-text" : "aqua-text"}>{completed ? "✓ Completed" : visit.status}</b></span><span><small>{completed ? "SERVICE TIME" : "ARRIVAL WINDOW"}</small><b>{visit.timing}</b></span><span><small>CARE TECHNICIAN</small><b>{visit.technician}</b></span><span><small>PROPERTY</small><b>1287 Hamilton Mill Pkwy</b></span></div>
    <div className="report-grid">
      <div className="report-main">
        <article className="report-section"><div className="report-section-title"><div><p className="eyebrow">SERVICE CHECKLIST</p><h2>{completed ? "Everything we completed" : "What we’ll take care of"}</h2></div><span>{visit.services.length}/{visit.services.length}</span></div><div className="report-services">{visit.services.map((service,i) => <div key={service}><i>✓</i><span><b>{service}</b><small>{i % 2 ? "Cleaned, inspected, and property protected" : "Service completed to the Kidd’s standard"}</small></span></div>)}</div></article>
        {completed && <article className="report-section"><div className="report-section-title"><div><p className="eyebrow">BEFORE & AFTER</p><h2>See the difference</h2></div><button onClick={onPhotos}>View all photos →</button></div><div className="proof-grid"><div className="proof-photo before"><span>BEFORE</span><div className="siding-lines"/><small>Rear patio</small></div><div className="proof-photo after"><span>AFTER</span><div className="siding-lines"/><small>Rear patio</small></div></div></article>}
      </div>
      <aside className="report-side">
        <article className="tech-note"><div className="tech-head"><div className="tech-avatar">{visit.technician === "Marcus T." ? "MT" : "KP"}</div><div><small>{completed ? "NOTE FROM YOUR TECHNICIAN" : "VISIT PREPARATION"}</small><b>{visit.technician}</b></div></div><p>“{visit.note}”</p></article>
        <article className="recommendation"><span>⌁</span><small>RECOMMENDATION</small><h3>{completed ? "Keep an eye on the west fence" : "Before we arrive"}</h3><p>{completed ? "We noticed light oxidation on two panels. We’ll reassess this during your next CARE visit." : "Please unlock gates, secure pets, and move delicate items away from service areas."}</p><b>{completed ? "MONITORING" : "GOOD TO KNOW"}</b></article>
        <button className="message-team" onClick={onMessage}>Message the CARE team <span>→</span></button>
      </aside>
    </div>
  </section>;
}

function PhotosView({ filter, setFilter, compareAt, setCompareAt, openPhoto }: { filter: string; setFilter: (filter: string) => void; compareAt: number; setCompareAt: (value: number) => void; openPhoto: () => void }) {
  const filters = ["All", "House", "Gutters", "Windows", "Patio", "Fence"];
  const albums = [
    { quarter: "Q2", date: "June 12, 2026", title: "Outdoor Living Refresh", count: 14, categories: ["Patio", "Fence", "House"], completed: true },
    { quarter: "Q1", date: "March 14, 2026", title: "Winter Reset", count: 18, categories: ["House", "Gutters", "Windows"], completed: true },
  ].filter(album => filter === "All" || album.categories.includes(filter));
  return <section className="photos-page">
    <div className="page-title-row"><div><p className="eyebrow">YOUR PROPERTY, DOCUMENTED</p><h1>Photos</h1><p>Every CARE visit includes professional before-and-after proof.</p></div><span className="photo-count">32 <small>PHOTOS</small></span></div>
    <div className="photo-filter" aria-label="Photo categories">{filters.map(item => <button className={filter === item ? "active" : ""} key={item} onClick={() => setFilter(item)}>{item}</button>)}</div>
    <article className="compare-card">
      <div className="compare-heading"><div><span className="latest-pill">LATEST COMPARISON</span><h2>Rear patio & siding</h2><p>Q2 Outdoor Living Refresh · June 12, 2026</p></div><button onClick={openPhoto}>Open full screen ↗</button></div>
      <div className="comparison" style={{"--compare": `${compareAt}%`} as React.CSSProperties}>
        <div className="compare-image before-image"/><div className="compare-image after-image"/>
        <span className="compare-label before-label">BEFORE</span><span className="compare-label after-label">AFTER</span>
        <div className="compare-line"><i>↔</i></div>
        <input aria-label="Drag to compare before and after" type="range" min="5" max="95" value={compareAt} onChange={event => setCompareAt(Number(event.target.value))}/>
      </div>
      <div className="compare-caption"><span><i>✓</i><b>House washing</b><small>Organic growth removed from siding and trim</small></span><span><i>✓</i><b>Exterior floor wash</b><small>Patio surface cleaned and refreshed</small></span><strong>Drag to compare</strong></div>
    </article>
    <div className="album-heading"><div><p className="eyebrow">VISIT ALBUMS</p><h2>{filter === "All" ? "Your CARE photo history" : `${filter} photos`}</h2></div><span>{albums.length} albums</span></div>
    {albums.length ? <div className="album-grid">{albums.map((album, albumIndex) => <article className="album-card" key={album.quarter}>
      <button className="album-cover" onClick={openPhoto} aria-label={`Open ${album.title} album`}><div className={`album-shot shot-${albumIndex}-a`}/><div className={`album-shot shot-${albumIndex}-b`}/><div className={`album-shot shot-${albumIndex}-c`}/><span>{album.count} PHOTOS</span></button>
      <div className="album-info"><div><span>{album.quarter} · {album.date}</span><h3>{album.title}</h3><p>{album.categories.join(" · ")}</p></div><button onClick={openPhoto}>→</button></div>
    </article>)}</div> : <div className="empty-albums"><span>▧</span><h3>No {filter.toLowerCase()} photos yet</h3><p>Photos in this category will appear after a completed CARE visit.</p><button onClick={() => setFilter("All")}>View all photos</button></div>}
    <div className="photo-promise"><span>✦</span><div><small>THE CARE PHOTO PROMISE</small><h3>Proof you can see. Care you can trust.</h3><p>We document your property during every visit so you always know what was cleaned, what improved, and what we’re watching.</p></div></div>
  </section>;
}

function TouchUpsView({ showToast, member }: { showToast: (message: string) => void; member: MemberRecord }) {
  const [requesting, setRequesting] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<"active" | "past" | null>(null);
  const [issue, setIssue] = useState("Green algae");
  const [description, setDescription] = useState("");
  const [preferredDay, setPreferredDay] = useState("Weekdays");
  const [preferredTime, setPreferredTime] = useState("Morning");
  const [photoAdded, setPhotoAdded] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const issueTypes = [["Green algae","⌁"],["Spider webs","✣"],["Dirty siding","⌂"],["Window issue","◇"],["Gutter issue","∪"],["Patio / porch","▱"],["Other","•••"]];
  const submitRequest = async (event: React.FormEvent) => { event.preventDefault(); const propertyId=member.properties?.[0]?.id; if(!propertyId){showToast("Your property record is missing. Please contact CARE support.");return;} const {error}=await supabase.from("touchup_requests").insert({member_id:member.id,property_id:propertyId,issue_type:issue,description,preferred_day:preferredDay,preferred_time:preferredTime,status:"received"}); if(error){showToast("We couldn’t submit that request. Please try again.");return;} setSubmitted(true); setRequesting(false); showToast("Touch-up request received! We’ll review it shortly."); };
  if (selectedRequest) {
    const activeRequest = selectedRequest === "active";
    return <section className="touchups-page request-detail-page">
      <button className="back-link" onClick={() => setSelectedRequest(null)}>← Back to touch-ups</button>
      <article className={activeRequest ? "touch-report-hero active" : "touch-report-hero complete"}>
        <div><p className="eyebrow">CARE PRIORITY TOUCH-UP</p><h1>{activeRequest ? (submitted ? issue : "Green algae on rear retaining wall") : "Front entry refresh"}</h1><p>{activeRequest ? "Your request is approved and waiting for a service time." : "This touch-up was completed and documented by your CARE team."}</p></div>
        <span>{activeRequest ? "APPROVED" : "✓ COMPLETED"}</span>
      </article>
      <div className="touch-detail-grid">
        <div>
          <article className="touch-detail-card"><p className="eyebrow">REQUEST DETAILS</p><h2>{activeRequest ? "What we’re taking care of" : "Work completed"}</h2><div className="detail-facts"><span><small>REQUEST NUMBER</small><b>{activeRequest ? `#${submitted ? "1031" : "1028"}` : "#0974"}</b></span><span><small>{activeRequest ? "SUBMITTED" : "COMPLETED"}</small><b>{activeRequest ? (submitted ? "Today" : "August 6, 2026") : "May 22, 2026"}</b></span><span><small>LOCATION</small><b>{activeRequest ? "Rear retaining wall" : "Front entry"}</b></span><span><small>CARE TECHNICIAN</small><b>{activeRequest ? "To be assigned" : "Marcus T."}</b></span></div><div className="touch-description"><i>{activeRequest ? "⌁" : "✣"}</i><div><b>{activeRequest ? "Organic growth" : "Spider webs and entry detail"}</b><p>{activeRequest ? (submitted ? description : "Small area of organic growth beginning near the lower left corner.") : "Removed spider webs from the porch ceiling, light fixtures, door surround, and entry trim."}</p></div></div></article>
          {!activeRequest && <article className="touch-detail-card"><p className="eyebrow">SERVICE PROOF</p><h2>Everything looks clean.</h2><div className="touch-proof"><div><span>BEFORE</span><small>Front entry</small></div><div><span>AFTER</span><small>Front entry</small></div></div></article>}
        </div>
        <aside>
          <article className="touch-status-card"><p className="eyebrow">{activeRequest ? "CURRENT STATUS" : "SERVICE SUMMARY"}</p><h2>{activeRequest ? "Approved for priority service" : "Completed in 38 minutes"}</h2><p>{activeRequest ? "We’re finding the best time for your touch-up. You’ll receive a message as soon as it’s scheduled." : "The front entry was detailed and inspected. No follow-up work is needed."}</p>{activeRequest && <div className="mini-tracker">{["Received","Reviewed","Approved","Scheduled"].map((step,index) => <span className={index < 3 ? "done" : ""} key={step}><i>{index < 3 ? "✓" : "4"}</i><b>{step}</b></span>)}</div>}</article>
          <button className="message-team" onClick={() => showToast("Your CARE team has been notified.")}>{activeRequest ? "Ask about scheduling" : "Ask about this service"} <span>→</span></button>
        </aside>
      </div>
    </section>;
  }
  return <section className="touchups-page">
    <div className="page-title-row"><div><p className="eyebrow">CARE MEMBER PRIORITY</p><h1>Touch-Ups</h1><p>Quick help between quarterly visits—because little things shouldn’t have to wait.</p></div><span className="priority-pill">✦ PRIORITY SERVICE</span></div>
    {!requesting && <article className="touchup-hero"><div className="touchup-spark">✦</div><div><small>YOUR CARE BENEFIT</small><h2>Need a quick touch-up?</h2><p>CARE members receive priority service between scheduled visits. Tell us what you noticed and we’ll take it from there.</p><div className="benefit-row"><span>✓ Monthly requests</span><span>✓ Priority scheduling</span><span>✓ Up to one hour included</span></div></div><button onClick={() => setRequesting(true)}>Request a touch-up <span>→</span></button></article>}
    {requesting && <form className="touchup-form" onSubmit={submitRequest}>
      <div className="form-head"><div><span>NEW REQUEST</span><h2>What can we take care of?</h2><p>Most requests take less than two minutes.</p></div><button type="button" aria-label="Close request form" onClick={() => setRequesting(false)}>×</button></div>
      <div className="form-section"><label>What did you notice?</label><div className="issue-grid">{issueTypes.map(([label,icon]) => <button type="button" key={label} className={issue === label ? "selected" : ""} onClick={() => setIssue(label)}><i>{icon}</i><span>{label}</span><b>✓</b></button>)}</div></div>
      <div className="form-section"><label htmlFor="touchup-description">Tell us a little more</label><textarea id="touchup-description" value={description} onChange={event => setDescription(event.target.value)} placeholder="Example: There’s a small patch of green growth returning on the back corner near the patio…" rows={4}/><small>{description.length}/300</small></div>
      <div className="form-section"><label>Add a photo <em>OPTIONAL</em></label><button type="button" className={photoAdded ? "photo-upload added" : "photo-upload"} onClick={() => setPhotoAdded(!photoAdded)}><span>{photoAdded ? "✓" : "+"}</span><div><b>{photoAdded ? "Photo attached" : "Upload a photo"}</b><small>{photoAdded ? "rear-siding-touchup.jpg · Tap to remove" : "A photo helps us prepare before we arrive"}</small></div></button></div>
      <div className="preference-grid"><div className="form-section"><label>Preferred days</label><div className="choice-row">{["Weekdays","Weekends","Either"].map(day => <button type="button" key={day} className={preferredDay === day ? "selected" : ""} onClick={() => setPreferredDay(day)}>{day}</button>)}</div></div><div className="form-section"><label>Preferred time</label><div className="choice-row">{["Morning","Afternoon","Anytime"].map(time => <button type="button" key={time} className={preferredTime === time ? "selected" : ""} onClick={() => setPreferredTime(time)}>{time}</button>)}</div></div></div>
      <div className="form-foot"><p>Submitting this request does not schedule a visit. Our CARE team will review it and confirm next steps.</p><button type="submit" disabled={!description.trim()}>Submit request <span>→</span></button></div>
    </form>}
    {!requesting && <>
      <div className="touch-section-title"><div><p className="eyebrow">ACTIVE REQUEST</p><h2>We’re on it.</h2></div><span>1 active</span></div>
      <article className="active-request"><div className="request-summary"><div className="request-icon">⌁</div><div><span>REQUEST #{submitted ? "1031" : "1028"} · {submitted ? "JUST NOW" : "AUGUST 6"}</span><h3>{submitted ? issue : "Green algae on rear retaining wall"}</h3><p>{submitted ? description : "Small area of organic growth beginning near the lower left corner."}</p></div><b>{submitted ? "RECEIVED" : "APPROVED"}</b></div><div className="request-tracker">{["Received","Reviewing","Approved","Scheduled","Completed"].map((step,index) => <div key={step} className={index <= (submitted ? 0 : 2) ? "done" : ""}><i>{index <= (submitted ? 0 : 2) ? "✓" : index+1}</i><span>{step}</span>{index < 4 && <b/>}</div>)}</div><div className="request-update"><span>{submitted ? "✓" : "◷"}</span><div><b>{submitted ? "Request received" : "Approved for priority service"}</b><p>{submitted ? "Our CARE team will review your request and send an update shortly." : "We’re finding the best time for your touch-up. You’ll receive a scheduling message soon."}</p></div><button onClick={() => setSelectedRequest("active")}>View details →</button></div></article>
      <div className="touch-section-title history"><div><p className="eyebrow">REQUEST HISTORY</p><h2>Past touch-ups</h2></div></div>
      <article className="past-request"><div className="past-check">✓</div><div><span>COMPLETED · MAY 22, 2026</span><h3>Spider webs around front entry</h3><p>Front porch, light fixtures, and entry trim detailed.</p></div><div><span>TECHNICIAN</span><b>Marcus T.</b></div><button onClick={() => setSelectedRequest("past")}>View report →</button></article>
      <div className="touchup-note"><span>i</span><p><strong>How touch-ups work:</strong> Requests are intended for quick maintenance between quarterly visits and include up to one hour of service. If more time is needed, we’ll always let you know first.</p></div>
    </>}
  </section>;
}

function MyHomeView({ showToast, navigate }: { showToast: (message: string) => void; navigate: (page: string, visitId?: string) => void }) {
  const health = [["Siding",96,"Excellent"],["Roof",89,"Good"],["Gutters",91,"Excellent"],["Concrete",86,"Good"],["Windows",95,"Excellent"],["Deck / Fence",84,"Watch"]] as const;
  const maintenance = [["House wash","Mar 14, 2026","Next: Sep 18, 2026","⌂"],["Roof treatment","Dec 8, 2025","Next: Dec 10, 2026","⌃"],["Gutter cleaning","Mar 14, 2026","Next: Sep 18, 2026","∪"],["Window cleaning","Mar 14, 2026","Next: Sep 18, 2026","◇"],["Concrete cleaning","Jun 12, 2026","Next: Sep 18, 2026","▱"]];
  return <section className="home-page">
    <div className="page-title-row"><div><p className="eyebrow">YOUR PROPERTY</p><h1>My Home</h1><p>Your exterior maintenance record—all in one place.</p></div><span className="protected-pill"><span>✓</span> HOME PROTECTED</span></div>
    <article className="property-hero"><div className="home-symbol"><span>⌂</span></div><div className="property-copy"><small>PRIMARY CARE PROPERTY</small><h2>1287 Hamilton Mill Parkway</h2><p>Dacula, Georgia 30019</p><div><span>CARE Member since <b>May 2026</b></span><span>Plan <b>Signature CARE</b></span></div></div><div className="property-stat"><span>2,840</span><small>EST. SQ. FT.</small><b>North Georgia Home</b></div><button onClick={() => showToast("Property details are ready to update.")}>•••</button></article>
    <div className="home-section-title"><div><p className="eyebrow">MAINTENANCE RECORD</p><h2>Your home’s care history</h2></div><span>Updated June 12, 2026</span></div>
    <div className="maintenance-grid">{maintenance.map(([title,date,next,icon]) => <article key={title}><div className="maintenance-icon">{icon}</div><small>LAST {title.toUpperCase()}</small><h3>{date}</h3><p>{next}</p><span>✓ UP TO DATE</span></article>)}</div>
    <div className="home-health-grid">
      <article className="home-health-report"><div className="home-health-head"><div><p className="eyebrow">HOME HEALTH</p><h2>Your exterior is looking great.</h2><p>Overall condition improved by 6 points after your Q2 CARE visit.</p></div><div className="home-score"><strong>92</strong><span>/100</span><small>EXCELLENT</small></div></div><div className="health-bars">{health.map(([label,score,rating]) => <div key={label}><div><span>{label}</span><b className={rating === "Watch" ? "watch" : ""}>{rating}</b></div><div className="health-track"><i style={{width:`${score}%`}}/></div><small>{score}</small></div>)}</div><button onClick={() => showToast("Opening your complete Home Health report…")}>View full health report <span>→</span></button></article>
      <aside className="home-insights"><article className="watching-panel"><div className="insight-icon">⌁</div><span>THINGS WE’RE WATCHING</span><h3>Rear retaining wall</h3><p>Minor organic growth is beginning near the lower left corner. Your active touch-up request covers this area.</p><div><b>WATCH</b><small>Not urgent</small></div><button onClick={() => navigate("Touch-Ups")}>View active request →</button></article><article className="next-service-panel"><span>RECOMMENDED NEXT SERVICE</span><h3>Q3 Home Exterior Refresh</h3><p>House washing, gutters, protective coating, and exterior floor cleaning.</p><div><b>SEP 18</b><small>Confirmed · 8–10 AM</small></div><button onClick={() => navigate("Visits", "q3")}>View visit →</button></article></aside>
    </div>
    <div className="home-section-title timeline-title"><div><p className="eyebrow">PROPERTY MAINTENANCE TIMELINE</p><h2>A home that’s always taken CARE of.</h2></div></div>
    <article className="maintenance-timeline">
      {[{date:"SEP 18",year:"2026",title:"Home Exterior Refresh",copy:"Your next quarterly CARE visit",type:"upcoming",services:"7 services",target:"q3"},{date:"JUN 12",year:"2026",title:"Outdoor Living Refresh",copy:"Patio, porch, fence, upholstery, and floors",type:"complete",services:"6 services · 14 photos",target:"q2"},{date:"MAY 22",year:"2026",title:"Priority Touch-Up",copy:"Front-entry cobweb removal",type:"touchup",services:"Completed in 38 min",target:"touchup"},{date:"MAR 14",year:"2026",title:"Winter Reset",copy:"House, gutters, coating, floors, and cans",type:"complete",services:"7 services · 18 photos",target:"q1"},{date:"DEC 08",year:"2025",title:"Roof & Property Care",copy:"Roof softwash and preservation treatment",type:"complete",services:"5 services · 12 photos",target:"q4"}].map((item,index) => <div className={`timeline-event ${item.type}`} key={item.date+item.title}><div className="timeline-date"><strong>{item.date}</strong><span>{item.year}</span></div><i>{item.type === "upcoming" ? index+1 : "✓"}</i><div className="timeline-copy"><span>{item.type === "upcoming" ? "UPCOMING" : item.type === "touchup" ? "CARE TOUCH-UP" : "COMPLETED VISIT"}</span><h3>{item.title}</h3><p>{item.copy}</p></div><b>{item.services}</b><button onClick={() => item.target === "touchup" ? navigate("Touch-Ups") : navigate("Visits", item.target)}>→</button></div>)}
    </article>
    <article className="home-footer-card"><img src="/kidds-prowash-logo.png" alt=""/><div><small>THE KIDD’S STANDARD</small><h2>Your home is protected until your next visit.</h2><p>Everything looks good—we’ll keep an eye on it.</p></div><span>92 <small>HOME HEALTH</small></span></article>
  </section>;
}

function RewardsView({ showToast }: { showToast: (message: string) => void }) {
  const referralLink = "kiddsprowash.com/refer/chase-0047";
  const copyLink = () => { navigator.clipboard?.writeText(`https://${referralLink}`); showToast("Your referral link was copied!"); };
  return <section className="rewards-page">
    <div className="page-title-row"><div><p className="eyebrow">CARE MEMBER PERKS</p><h1>Rewards</h1><p>Share CARE with a neighbor. We’ll cover a month for you.</p></div><span className="reward-balance"><b>2</b><small>FREE MONTHS<br/>EARNED</small></span></div>
    <article className="referral-hero"><div className="reward-burst">★</div><div className="referral-copy"><small>THE CARE REFERRAL REWARD</small><h2>Every successful referral<br/>earns you a free month.</h2><p>Your neighbor gets a home that’s taken care of. You get one month of CARE membership on us—every single time.</p><div className="reward-equation"><span><b>1</b> verified referral</span><i>→</i><span><b>1</b> free CARE month</span></div></div><div className="reward-total"><span>YOU’VE EARNED</span><strong>$480</strong><p>2 free months</p><small>Applied automatically to your membership</small></div></article>
    <div className="share-card"><div><p className="eyebrow">YOUR PERSONAL REFERRAL LINK</p><h2>Know a neighbor who’d love CARE?</h2><p>Send them your link. Once they become an active CARE member, your next free month is automatically added.</p></div><div className="link-box"><span>{referralLink}</span><button onClick={copyLink}>Copy link</button></div><div className="share-actions"><button onClick={() => showToast("Opening your text message app…")}><i>◌</i><span><b>Share via text</b><small>Send a quick invite</small></span></button><button onClick={() => showToast("Opening a referral email…")}><i>✉</i><span><b>Share via email</b><small>Include your CARE story</small></span></button><button onClick={() => showToast("Share options are ready!")}><i>↗</i><span><b>More ways to share</b><small>Copy or send anywhere</small></span></button></div></div>
    <div className="rewards-grid">
      <article className="referral-progress"><div className="reward-section-head"><div><p className="eyebrow">YOUR REFERRAL PROGRESS</p><h2>Two homes now taken CARE of.</h2></div><span>2 referrals</span></div><div className="referral-people"><div className="referred-home complete"><i>✓</i><span><b>The Johnsons</b><small>CARE member since June 2026</small></span><strong>1 FREE MONTH</strong></div><div className="referred-home complete"><i>✓</i><span><b>Sarah Miller</b><small>CARE member since July 2026</small></span><strong>1 FREE MONTH</strong></div><div className="referred-home next"><i>3</i><span><b>Your next neighbor</b><small>Share your link to earn another month</small></span><button onClick={copyLink}>Invite →</button></div></div><div className="milestone"><div className="milestone-icon">✦</div><div><small>NEXT MILESTONE · 3 REFERRALS</small><h3>Unlock a $100 ProWash service credit</h3><p>One more successful referral earns your free month plus a bonus service credit.</p></div><span><b>2</b>/3</span></div></article>
      <aside className="reward-summary"><p className="eyebrow">REWARD SUMMARY</p><h3>Your CARE rewards</h3><div><span><i>★</i><small>FREE MONTHS EARNED</small><b>2</b></span><span><i>$</i><small>TOTAL VALUE</small><b>$480</b></span><span><i>✓</i><small>REWARDS USED</small><b>1</b></span></div><p>One free month has been applied. Your second will be applied to September billing.</p><button onClick={() => showToast("Opening your reward history…")}>View reward history →</button></aside>
    </div>
    <div className="exclusive-heading"><div><p className="eyebrow">CARE MEMBER EXCLUSIVES</p><h2>More reasons membership pays.</h2></div><span>Member-only offers</span></div>
    <div className="exclusive-grid">
      <article className="exclusive-card holiday"><div className="offer-art"><span>✦</span><i>20%</i></div><div><span>HOLIDAY FAVORITE</span><h3>20% off Christmas lighting</h3><p>CARE members save on professional design, installation, maintenance, removal, and storage.</p><small>Priority booking included · 2026 season</small><button onClick={() => showToast("Christmas lighting details are ready!")}>View offer →</button></div></article>
      <article className="exclusive-card"><div className="offer-icon">▱</div><div><span>PROPERTY UPGRADE</span><h3>20% off concrete sealing</h3><p>Protect freshly cleaned concrete from moisture, staining, and seasonal wear.</p><small>Available after any CARE floor wash</small><button onClick={() => showToast("Concrete sealing details are ready!")}>View offer →</button></div></article>
      <article className="exclusive-card"><div className="offer-icon">◷</div><div><span>MEMBER ACCESS</span><h3>First choice of seasonal dates</h3><p>CARE members receive early access to holiday and spring-cleaning calendars.</p><small>Automatically included</small><button onClick={() => showToast("Your priority booking access is active.")}>Learn more →</button></div></article>
    </div>
    <article className="reward-how"><div><span>1</span><b>Share your link</b><small>Invite a friend or neighbor</small></div><i>→</i><div><span>2</span><b>They join CARE</b><small>We verify their active membership</small></div><i>→</i><div><span>3</span><b>Your month is free</b><small>Credit applies automatically</small></div></article>
  </section>;
}
