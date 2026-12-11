"use client";
import "./theme/marketing.css";
import { Icon } from "./theme/icons";

const APP = "https://app.rewashclub.com";
const PILOT = "mailto:kiddsprowash@gmail.com?subject=ReWash%20Club%20Pilot";

const features = [
  ["agreement", "Agreements & pricing", "Build a plan, price it, and send it for a signature. Track what is signed, waiting, and how much recurring revenue it adds."],
  ["calendar", "Scheduling", "Every member gets four visits a year. See what is booked, what still needs a date, and drag visits to a new day."],
  ["today", "Today for your crew", "One list for the day: on the way, started, checklist done, photos added, report sent to the member."],
  ["photo", "Photos & visit reports", "Before and after photos are saved by visit, so every member has proof of the work you did."],
  ["heart", "Home health", "Score each part of the home after a visit. Members see what is in good shape and what needs care."],
  ["sparkle", "Touch-ups & rewards", "Members request touch-ups from their phone and earn free months when they refer a neighbor."],
] as const;

const steps = [
  ["Brand your workspace", "Upload your logo. ReWash Club picks up your colors and uses them in your admin and every member portal."],
  ["Add members and send plans", "Create a member, choose their services, and send the agreement. They sign from their phone."],
  ["Run every visit", "Work the day from Today, check off services, add photos, and publish the report to the member."],
] as const;

export default function MarketingSite() {
  return (
    <main className="mk rw-platform" id="top">
      <header className="mk-nav">
        <div className="mk-wrap mk-nav-row">
          <a className="mk-logo" href="#top" aria-label="ReWash Club home">
            <img src="/rewash-club-mark.png" alt="ReWash Club" />
          </a>
          <nav className="mk-links" aria-label="Site">
            <a href="#features">Features</a>
            <a href="#portal">Member portal</a>
            <a href="#how">How it works</a>
            <a href="/demo">Product tour</a>
          </nav>
          <div className="mk-nav-cta">
            <a className="mk-btn mk-btn-ghost" href={`${APP}/admin`}>Sign in</a>
            <a className="mk-btn mk-btn-primary" href={PILOT}>Request a pilot</a>
          </div>
        </div>
      </header>

      <section className="mk-hero">
        <div className="mk-wrap mk-hero-grid">
          <div className="mk-hero-copy">
            <span className="mk-eyebrow"><i /> Built for exterior cleaning companies</span>
            <h1>Turn one-time washes into <em>recurring revenue.</em></h1>
            <p>ReWash Club runs your service plans from start to finish: agreements, quarterly visits, field work, photos, and a member portal with your name on it.</p>
            <div className="mk-hero-actions">
              <a className="mk-btn mk-btn-primary mk-btn-lg" href="/demo">Take the product tour <Icon name="chevron" size={16} /></a>
              <a className="mk-btn mk-btn-ghost mk-btn-lg" href={PILOT}>Request a pilot</a>
            </div>
            <ul className="mk-checks">
              <li><Icon name="check" size={16} /> Your logo and colors</li>
              <li><Icon name="check" size={16} /> Works on any phone</li>
              <li><Icon name="check" size={16} /> Text and email updates</li>
            </ul>
          </div>
          <div className="mk-hero-art" aria-hidden="true">
            <Browser src="/product/admin-dashboard.webp" url="app.rewashclub.com/admin" />
            <div className="mk-phone mk-hero-phone"><img src="/product/member-phone.webp" alt="" /></div>
          </div>
        </div>
      </section>

      <section className="mk-strip">
        <div className="mk-wrap">
          {["Agreements", "Scheduling", "Field work", "Photos", "Member portal", "Rewards"].map((x) => <span key={x}>{x}</span>)}
        </div>
      </section>

      <section className="mk-section" id="features">
        <div className="mk-wrap">
          <SectionHead eyebrow="Everything in one place" title="The whole service plan, from first sale to last visit." copy="Your office, your crew, and your members all see the same plan and the same progress." />
          <div className="mk-feature-grid">
            {features.map(([icon, title, copy]) => (
              <article className="mk-card mk-feature" key={title}>
                <span className="mk-feature-icon"><Icon name={icon} size={20} /></span>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mk-section mk-alt">
        <div className="mk-wrap mk-split">
          <div className="mk-split-copy">
            <span className="mk-eyebrow-plain">Agreements</span>
            <h2>Know your recurring revenue at a glance.</h2>
            <p>Send a plan in a few clicks. See monthly and yearly revenue, what is waiting on a signature, and resend with one tap.</p>
            <ul className="mk-list">
              <li><Icon name="check" size={16} /> Monthly, quarterly, or yearly billing</li>
              <li><Icon name="check" size={16} /> Your own terms on every agreement</li>
              <li><Icon name="check" size={16} /> Signed from the member&apos;s phone</li>
            </ul>
          </div>
          <Browser src="/product/agreements.webp" url="app.rewashclub.com/admin" />
        </div>
      </section>

      <section className="mk-section">
        <div className="mk-wrap mk-split mk-split-flip">
          <div className="mk-split-copy">
            <span className="mk-eyebrow-plain">Field work</span>
            <h2>Run the day without the paperwork.</h2>
            <p>Your crew sees the route in order. Mark on the way and the member gets a text. Check off services, add photos, and publish the report.</p>
            <ul className="mk-list">
              <li><Icon name="check" size={16} /> Day, week, and month calendar</li>
              <li><Icon name="check" size={16} /> Visits that need a date stay in view</li>
              <li><Icon name="check" size={16} /> Before and after photos by visit</li>
            </ul>
          </div>
          <Browser src="/product/today.webp" url="app.rewashclub.com/admin" />
        </div>
      </section>

      <section className="mk-section mk-portal" id="portal">
        <div className="mk-wrap mk-split">
          <div className="mk-portal-art" aria-hidden="true">
            <Browser src="/product/photos.webp" url="yourcompany.com/portal" />
            <div className="mk-phone mk-portal-phone"><img src="/product/member-phone.webp" alt="" /></div>
          </div>
          <div className="mk-split-copy">
            <span className="mk-eyebrow-plain">Member portal</span>
            <h2>A home for every member, with your name on it.</h2>
            <p>Members see their next visit, past reports and photos, their home health score, and their rewards. They can message you or ask for a touch-up any time.</p>
            <ul className="mk-list">
              <li><Icon name="check" size={16} /> Your logo, colors, and domain</li>
              <li><Icon name="check" size={16} /> Made for phones first</li>
              <li><Icon name="check" size={16} /> Referral rewards built in</li>
            </ul>
            <a className="mk-btn mk-btn-ghost" href="/demo">See it in the tour <Icon name="chevron" size={16} /></a>
          </div>
        </div>
      </section>

      <section className="mk-section mk-brand">
        <div className="mk-wrap"><div className="mk-brand-card mk-card">
          <div>
            <span className="mk-eyebrow-plain">White label</span>
            <h2>Upload your logo. We do the rest.</h2>
            <p>ReWash Club reads the colors from your logo and uses them across your admin and member portal. Your members only see your company.</p>
          </div>
          <div className="mk-swatches" aria-hidden="true">
            {["#0a7f98", "#d9480f", "#6741d9", "#2b8a3e"].map((c) => (
              <span key={c} style={{ ["--c" as string]: c }}>
                <i /><b /><em />
              </span>
            ))}
          </div>
        </div></div>
      </section>

      <section className="mk-section" id="how">
        <div className="mk-wrap">
          <SectionHead eyebrow="Getting started" title="Up and running in an afternoon." copy="No new hardware and nothing to install. Your crew uses the phones they already have." center />
          <div className="mk-steps">
            {steps.map(([title, copy], i) => (
              <article className="mk-card mk-step" key={title}>
                <span className="mk-step-num">{i + 1}</span>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mk-cta">
        <div className="mk-wrap"><div className="mk-cta-card">
          <div>
            <h2>Build a service plan your customers keep.</h2>
            <p>We are onboarding a small group of exterior cleaning companies. Tell us about yours.</p>
          </div>
          <div className="mk-cta-actions">
            <a className="mk-btn mk-btn-light mk-btn-lg" href={PILOT}>Request a pilot</a>
            <a className="mk-btn mk-btn-outline-light mk-btn-lg" href="/demo">Take the tour</a>
          </div>
        </div></div>
      </section>

      <footer className="mk-footer">
        <div className="mk-wrap mk-footer-grid">
          <div className="mk-footer-lead">
            <img src="/rewash-club-mark.png" alt="ReWash Club" />
            <p>Service plans for exterior cleaning companies.</p>
          </div>
          <nav aria-label="Product"><b>Product</b><a href="#features">Features</a><a href="#portal">Member portal</a><a href="/demo">Product tour</a></nav>
          <nav aria-label="Account"><b>Account</b><a href={`${APP}/admin`}>Company sign in</a><a href={PILOT}>Request a pilot</a></nav>
          <nav aria-label="Legal"><b>Legal</b><a href="/privacy">Privacy policy</a><a href="/terms">Terms and SMS terms</a></nav>
        </div>
        <div className="mk-wrap mk-footer-bottom">
          <span>© {new Date().getFullYear()} ReWash Club</span>
          <a href="#top">Back to top</a>
        </div>
      </footer>
    </main>
  );
}

function SectionHead({ eyebrow, title, copy, center }: { eyebrow: string; title: string; copy: string; center?: boolean }) {
  return (
    <header className={`mk-head${center ? " mk-head-center" : ""}`}>
      <span className="mk-eyebrow-plain">{eyebrow}</span>
      <h2>{title}</h2>
      <p>{copy}</p>
    </header>
  );
}

function Browser({ src, url }: { src: string; url: string }) {
  return (
    <figure className="mk-browser">
      <div className="mk-browser-bar"><i /><i /><i /><span>{url}</span></div>
      <img src={src} alt="" loading="lazy" />
    </figure>
  );
}
