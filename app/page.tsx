"use client";

import { useState } from "react";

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
  const [active, setActive] = useState("Dashboard");
  const [notices, setNotices] = useState(2);
  const [toast, setToast] = useState("");
  const [visitTab, setVisitTab] = useState("Upcoming");
  const [selectedVisit, setSelectedVisit] = useState<string | null>(null);

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  };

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
            <button key={label} className={active === label ? "nav-item active" : "nav-item"} onClick={() => { setActive(label); setSelectedVisit(null); }}>
              <span>{icon}</span>{label}{label === "Touch-Ups" && <i>1</i>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="concierge" onClick={() => showToast("CARE Concierge is ready to help.")}>
            <span className="concierge-icon">◌</span>
            <span><strong>CARE Concierge</strong><small>We’re here when you need us</small></span>
          </button>
          <div className="profile-mini">
            <div className="avatar">CK</div>
            <span><strong>Chase Kidd</strong><small>Member #0047</small></span>
            <button aria-label="Open profile">•••</button>
          </div>
        </div>
      </aside>

      <section className="content">
        <header className="topbar">
          <div className="mobile-brand"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash" /><strong>CARE <em>MEMBER</em></strong></div>
          <div className="top-actions">
            <button className="icon-btn" aria-label="Notifications" onClick={() => setNotices(0)}>♢{notices > 0 && <b>{notices}</b>}</button>
            <div className="avatar desktop-avatar">CK</div>
          </div>
        </header>

        <div className="page">
          {active === "Visits" ? (
            selectedVisit ? <VisitDetail visit={visitRecords.find(v => v.id === selectedVisit)!} onBack={() => setSelectedVisit(null)} showToast={showToast} /> : <VisitsView tab={visitTab} setTab={setVisitTab} onOpen={setSelectedVisit} />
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
                  <button onClick={() => showToast(`Opening ${item.quarter} service details…`)}>View quarter details <span>→</span></button>
                </article>
              ))}
            </div>
            <div className="member-perks"><span>✦</span><p><strong>Included between visits:</strong> monthly touch-ups, debris removal, and pollen removal by request.</p><button onClick={() => showToast("Opening your CARE benefits…")}>See all benefits</button></div>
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
              <div className="reward-icon">★</div><p className="eyebrow">CARE REWARDS</p><h3>You’re one referral away.</h3><p>Refer one more neighbor and unlock a <strong>$100 gift card.</strong></p>
              <div className="referral-track"><i/><i/><i className="empty"/></div>
              <div className="referral-label"><span>2 of 3 referrals</span><b>1 to go</b></div>
              <button onClick={() => showToast("Referral link copied to your clipboard!")}>Share your CARE link <span>↗</span></button>
            </article>
          </section>

          <section className="lower-grid">
            <article className="touch-card">
              <span className="sparkles">✦</span><div><p className="eyebrow">MEMBER PRIORITY</p><h2>Need a quick touch-up?</h2><p>Priority help between scheduled visits—it’s one of the perks of CARE.</p></div><button onClick={() => showToast("Starting a new touch-up request…")}>Request a touch-up</button>
            </article>
            <article className="watch-card"><div className="watch-icon">⌁</div><div><p className="eyebrow">THINGS WE’RE WATCHING</p><h3>Rear retaining wall</h3><p>Minor organic growth is beginning. No action needed—we’ll check it again in September.</p></div><span>MONITORING</span></article>
          </section>

          <footer><span>Protected by Kidd’s ProWash CARE</span><span>Questions? <button onClick={() => showToast("Opening CARE Concierge…")}>Message your concierge</button></span></footer>
          </>
          )}
        </div>
      </section>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {nav.slice(0,5).map(([label, icon]) => <button key={label} onClick={() => { setActive(label); setSelectedVisit(null); }} className={active === label ? "active" : ""}><span>{icon}</span>{label === "Touch-Ups" ? "Touch-up" : label}</button>)}
      </nav>
      {toast && <div className="toast"><span>✓</span>{toast}</div>}
    </main>
  );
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

function VisitDetail({ visit, onBack, showToast }: { visit: typeof visitRecords[number]; onBack: () => void; showToast: (message: string) => void }) {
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
        {completed && <article className="report-section"><div className="report-section-title"><div><p className="eyebrow">BEFORE & AFTER</p><h2>See the difference</h2></div><button onClick={() => showToast("Opening the full visit album…")}>View all photos →</button></div><div className="proof-grid"><div className="proof-photo before"><span>BEFORE</span><div className="siding-lines"/><small>Rear patio</small></div><div className="proof-photo after"><span>AFTER</span><div className="siding-lines"/><small>Rear patio</small></div></div></article>}
      </div>
      <aside className="report-side">
        <article className="tech-note"><div className="tech-head"><div className="tech-avatar">{visit.technician === "Marcus T." ? "MT" : "KP"}</div><div><small>{completed ? "NOTE FROM YOUR TECHNICIAN" : "VISIT PREPARATION"}</small><b>{visit.technician}</b></div></div><p>“{visit.note}”</p></article>
        <article className="recommendation"><span>⌁</span><small>RECOMMENDATION</small><h3>{completed ? "Keep an eye on the west fence" : "Before we arrive"}</h3><p>{completed ? "We noticed light oxidation on two panels. We’ll reassess this during your next CARE visit." : "Please unlock gates, secure pets, and move delicate items away from service areas."}</p><b>{completed ? "MONITORING" : "GOOD TO KNOW"}</b></article>
        <button className="message-team" onClick={() => showToast("Opening CARE Concierge…")}>Message the CARE team <span>→</span></button>
      </aside>
    </div>
  </section>;
}
