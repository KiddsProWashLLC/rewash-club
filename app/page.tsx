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

export default function Home() {
  const [active, setActive] = useState("Dashboard");
  const [notices, setNotices] = useState(2);
  const [toast, setToast] = useState("");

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
            <button key={label} className={active === label ? "nav-item active" : "nav-item"} onClick={() => setActive(label)}>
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
              <button className="primary" onClick={() => showToast("Opening your September visit details…")}>View upcoming visit <span>→</span></button>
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
        </div>
      </section>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {nav.slice(0,5).map(([label, icon]) => <button key={label} onClick={() => setActive(label)} className={active === label ? "active" : ""}><span>{icon}</span>{label === "Touch-Ups" ? "Touch-up" : label}</button>)}
      </nav>
      {toast && <div className="toast"><span>✓</span>{toast}</div>}
    </main>
  );
}
