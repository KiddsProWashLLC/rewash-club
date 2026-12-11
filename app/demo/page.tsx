"use client";

import { useState } from "react";
import "../theme/marketing.css";
import "./demo.css";
import { Icon } from "../theme/icons";

const PILOT = "mailto:kiddsprowash@gmail.com?subject=ReWash%20Club%20Pilot";

const pages = [
  { name: "Dashboard", area: "Admin", icon: "dashboard", image: "/product/admin-dashboard.webp", url: "app.rewashclub.com/admin", title: "Start the day knowing what needs you.", copy: "Today's route, missed visits, open touch-ups, unread messages, and your recurring revenue, all on the first screen." },
  { name: "Today", area: "Admin", icon: "today", image: "/product/today.webp", url: "app.rewashclub.com/admin", title: "Move every job through the day.", copy: "Pick a stop, mark on the way, check off each service, add photos, and publish the report to the member." },
  { name: "Schedule", area: "Admin", icon: "calendar", image: "/product/schedule.webp", url: "app.rewashclub.com/admin", title: "See what is booked and what is not.", copy: "Day, week, and month views. Visits that still need a date stay in view, and you can drag a visit to a new day." },
  { name: "Agreements", area: "Admin", icon: "agreement", image: "/product/agreements.webp", url: "app.rewashclub.com/admin", title: "Turn a plan into signed recurring revenue.", copy: "Send agreements, see who has signed, resend with one tap, and track monthly and yearly revenue." },
  { name: "Member home", area: "Member", icon: "home", image: "/product/member-portal.webp", url: "yourcompany.com/portal", title: "Give every member a home for their plan.", copy: "Members see their next visit, how many visits are done, their home health score, and shortcuts to everything else." },
  { name: "Photos", area: "Member", icon: "photo", image: "/product/photos.webp", url: "yourcompany.com/portal", title: "Prove the work after every visit.", copy: "Before and after photos are grouped by visit, so members always have a record of what you did." },
  { name: "Home health", area: "Member", icon: "heart", image: "/product/home-health.webp", url: "yourcompany.com/portal", title: "Show members how their home is doing.", copy: "A score for each part of the home after every visit, plus anything your crew wants them to keep an eye on." },
] as const;

export default function DemoPage() {
  const [index, setIndex] = useState(0),
    current = pages[index],
    last = index === pages.length - 1;
  const go = (next: number) => setIndex((next + pages.length) % pages.length);
  return (
    <main className="mk demo rw-platform">
      <header className="mk-nav">
        <div className="mk-wrap mk-nav-row">
          <a className="mk-logo" href="/" aria-label="ReWash Club home">
            <img src="/rewash-club-mark.png" alt="ReWash Club" />
          </a>
          <span className="demo-label">Product tour</span>
          <div className="mk-nav-cta">
            <a className="mk-btn mk-btn-ghost" href="/"><Icon name="back" size={16} /> Website</a>
            <a className="mk-btn mk-btn-primary" href={PILOT}>Request a pilot</a>
          </div>
        </div>
      </header>

      <div className="mk-wrap demo-body">
        <div className="demo-intro">
          <div>
            <h1>See ReWash Club in seven screens.</h1>
            <p>Sample data only. Move from the office to the member&apos;s phone with Next.</p>
          </div>
          <span className="demo-count">{index + 1} of {pages.length}</span>
        </div>

        <div className="demo-layout">
          <nav className="demo-steps" aria-label="Tour pages">
            {(["Admin", "Member"] as const).map((area) => (
              <div key={area} className="demo-group">
                <small>{area === "Admin" ? "Your team" : "Your members"}</small>
                {pages.map((page, i) => page.area === area && (
                  <button
                    key={page.name}
                    className={`demo-step${i === index ? " active" : ""}${i < index ? " done" : ""}`}
                    aria-current={i === index ? "step" : undefined}
                    onClick={() => setIndex(i)}
                  >
                    <span className="demo-step-icon">{i < index ? <Icon name="check" size={16} /> : <Icon name={page.icon} size={16} />}</span>
                    {page.name}
                  </button>
                ))}
              </div>
            ))}
          </nav>

          <section className="demo-stage">
            <figure className="mk-browser demo-browser">
              <div className="mk-browser-bar"><i /><i /><i /><span>{current.url}</span></div>
              <img key={current.image} src={current.image} alt={`${current.name} screen in ReWash Club`} />
            </figure>
            <div className="mk-card demo-caption">
              <div>
                <span className="mk-eyebrow-plain">{current.area === "Admin" ? "Your team" : "Your members"} · {current.name}</span>
                <h2>{current.title}</h2>
                <p>{current.copy}</p>
              </div>
              <div className="demo-actions">
                <button className="mk-btn mk-btn-ghost" onClick={() => go(index - 1)} disabled={index === 0}>
                  <Icon name="back" size={16} /> Back
                </button>
                <button className="mk-btn mk-btn-primary" onClick={() => go(index + 1)}>
                  {last ? "Start over" : "Next"} {!last && <Icon name="chevron" size={16} />}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>

      <section className="mk-cta">
        <div className="mk-wrap"><div className="mk-cta-card">
          <div>
            <h2>Sell it. Schedule it. Do it. Prove it.</h2>
            <p>One system for your team and every member on a plan.</p>
          </div>
          <div className="mk-cta-actions">
            <a className="mk-btn mk-btn-light mk-btn-lg" href={PILOT}>Request a pilot</a>
          </div>
        </div></div>
      </section>
    </main>
  );
}
