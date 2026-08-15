"use client";

import { useState } from "react";
import "./demo.css";

const views = {
  admin: {
    label: "Admin workspace",
    image: "/rewash-admin-dashboard.png",
    steps: [
      ["Today at a glance", "See visits, missed work, touch-ups, and messages without hunting through menus."],
      ["Run the route", "Open today’s jobs, update status, complete checklists, and keep the office informed."],
      ["Know what needs attention", "Upcoming visits and exceptions stay visible so recurring work never slips."],
    ],
  },
  member: {
    label: "Member portal",
    image: "/rewash-member-portal.png",
    steps: [
      ["Make the plan feel valuable", "Members immediately see their next service, completed visits, and year-round benefits."],
      ["Keep everything together", "Reports, photos, touch-ups, rewards, and agreements live in one branded home."],
      ["Give customers confidence", "Clear visit status and service details reduce questions while making the experience feel premium."],
    ],
  },
} as const;

export default function DemoPage() {
  const [view, setView] = useState<keyof typeof views>("admin");
  const [step, setStep] = useState(0);
  const current = views[view];
  const changeView = (next: keyof typeof views) => { setView(next); setStep(0); };
  return <main className="demo-page">
    <header className="demo-topbar">
      <a href="/" className="demo-brand"><img src="/rewash-club-logo.png" alt="ReWash Club"/></a>
      <div><span>INTERACTIVE PRODUCT TOUR</span><b>Explore ReWash Club</b></div>
      <a href="/">← Back to website</a>
    </header>
    <section className="demo-intro">
      <div><p>NO LOGIN · NO REAL CUSTOMER DATA</p><h1>See how the whole experience fits together.</h1></div>
      <div className="demo-switch" role="tablist" aria-label="Demo view">
        {(Object.keys(views) as (keyof typeof views)[]).map(key => <button role="tab" aria-selected={view===key} className={view===key?"active":""} onClick={()=>changeView(key)} key={key}>{views[key].label}</button>)}
      </div>
    </section>
    <section className="demo-stage">
      <div className="demo-browser">
        <header><i/><i/><i/><span>app.rewashclub.com · demo</span></header>
        <img src={current.image} alt={`${current.label} demo`}/>
        <button className={`demo-hotspot spot-${step+1}`} aria-label={`Tour point ${step+1}`} onClick={()=>setStep((step+1)%current.steps.length)}>{step+1}</button>
      </div>
      <aside className="demo-guide">
        <p>{current.label.toUpperCase()} · {step+1} OF {current.steps.length}</p>
        <h2>{current.steps[step][0]}</h2>
        <span>{current.steps[step][1]}</span>
        <div>{current.steps.map((_,i)=><button aria-label={`Open step ${i+1}`} className={i===step?"active":""} onClick={()=>setStep(i)} key={i}>{i+1}</button>)}</div>
        <button className="demo-next" onClick={()=>setStep((step+1)%current.steps.length)}>Next highlight →</button>
      </aside>
    </section>
    <footer className="demo-footer"><div><p>Ready to see it with your own brand?</p><h2>Launch a pilot workspace.</h2></div><a href="mailto:kiddsprowash@gmail.com?subject=ReWash%20Club%20Pilot">Request pilot access →</a></footer>
  </main>;
}
