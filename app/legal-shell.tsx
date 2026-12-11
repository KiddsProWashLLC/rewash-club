import Link from "next/link";
import "./legal.css";

export default function LegalShell({kicker,title,summary,children}:{kicker:string;title:string;summary:string;children:React.ReactNode}){
 return <main className="legal-page rw-platform">
  <nav className="legal-nav" aria-label="Legal page navigation">
   <Link href="/"><img src="/rewash-club-mark.png" alt="ReWash Club"/></Link>
   <div className="legal-nav-links"><Link href="/">Home</Link><Link href="https://app.rewashclub.com">Open ReWash →</Link></div>
  </nav>
  <article className="legal-main">
   <p className="legal-kicker">{kicker}</p><h1>{title}</h1><p className="legal-updated">Effective August 16, 2026 · Last updated August 16, 2026</p>
   <p className="legal-summary">{summary}</p>{children}
  </article>
  <footer className="legal-footer"><small>© 2026 ReWash Club. All rights reserved.</small><div><Link href="/privacy">Privacy</Link><Link href="/terms">Terms &amp; SMS Terms</Link><a href="mailto:support@rewashclub.com">Support</a></div></footer>
 </main>
}
