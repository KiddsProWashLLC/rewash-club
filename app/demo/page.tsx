"use client";

import { useState } from "react";
import "./demo.css";

const pages = [
  {name:"Dashboard",area:"Admin",image:"/rewash-admin-dashboard.png",title:"Start with a clear command center.",copy:"See today’s visits, missed work, open touch-ups, and member messages the moment you sign in.",path:"admin · dashboard",spot:"38% 37%"},
  {name:"Today",area:"Admin",image:"/rewash-admin-dashboard.png",title:"Move every job through the day.",copy:"Crews can mark on the way, start work, complete services, and keep every customer update connected.",path:"admin · today",spot:"45% 68%"},
  {name:"Schedule",area:"Admin",image:"/rewash-admin-dashboard.png",title:"Know what is scheduled—and what is not.",copy:"Quarterly visits, overdue work, and jobs needing dates stay visible so recurring revenue never gets forgotten.",path:"admin · schedule",spot:"77% 67%"},
  {name:"Agreements",area:"Admin",image:"/rewash-agreements.png",title:"Turn a plan into signed recurring revenue.",copy:"Create pricing, send the service agreement, follow acceptance, and understand MRR and ARR from the real agreement workspace.",path:"admin · agreements",spot:"71% 49%"},
  {name:"Member home",area:"Member",image:"/rewash-member-portal.png",title:"Make the plan feel valuable all year.",copy:"Members instantly see their next visit, completed work, home health, rewards, and available touch-ups.",path:"member · home",spot:"52% 42%"},
  {name:"Photos & reports",area:"Member",image:"/rewash-member-portal.png",title:"Prove the work after every visit.",copy:"Service photos, descriptions, checklists, and published reports give members a permanent record of the care delivered.",path:"member · visits & photos",spot:"19% 31%"},
] as const;

export default function DemoPage(){
 const[index,setIndex]=useState(0),current=pages[index];
 const go=(next:number)=>setIndex((next+pages.length)%pages.length);
 return <main className="demo-page">
  <header className="demo-topbar"><a href="/" className="demo-brand"><img src="/rewash-club-logo.png" alt="ReWash Club"/></a><div><span>INTERACTIVE PRODUCT TOUR</span><b>Explore ReWash Club</b></div><a href="/">← Back to website</a></header>
  <section className="demo-intro"><div><p>NO LOGIN · NO REAL CUSTOMER DATA</p><h1>Walk through the complete service-plan experience.</h1><span>Use Next to move from the office dashboard all the way to the customer’s finished service record.</span></div><b>{index+1} / {pages.length}</b></section>
  <nav className="demo-path" aria-label="Demo pages">{pages.map((page,i)=><button className={i===index?"active":i<index?"complete":""} onClick={()=>setIndex(i)} key={page.name}><i>{i<index?"✓":i+1}</i><span><small>{page.area}</small>{page.name}</span></button>)}</nav>
  <section className="demo-stage">
   <div className="demo-browser"><header><i/><i/><i/><span>app.rewashclub.com · {current.path}</span></header><div className="demo-screen"><img src={current.image} alt={`Full ReWash Club ${current.name} interface`}/><button className="demo-hotspot" style={{left:current.spot.split(" ")[0],top:current.spot.split(" ")[1]}} aria-label="Highlighted feature">{index+1}</button></div></div>
   <aside className="demo-guide"><p>{current.area.toUpperCase()} EXPERIENCE · PAGE {index+1}</p><h2>{current.title}</h2><span>{current.copy}</span><div className="demo-page-actions"><button onClick={()=>go(index-1)} disabled={index===0}>← Previous</button><button className="demo-next" onClick={()=>go(index+1)}>{index===pages.length-1?"Restart tour ↻":"Next page →"}</button></div></aside>
  </section>
  <footer className="demo-footer"><div><p>That is the complete loop.</p><h2>Sell it. Schedule it. Deliver it. Prove it.</h2><span>One polished system for your team and every service-plan member.</span></div><a href="mailto:kiddsprowash@gmail.com?subject=ReWash%20Club%20Pilot">Request pilot access →</a></footer>
 </main>
}
