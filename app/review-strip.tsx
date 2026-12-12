"use client";
// A company's Google rating and a few of its best reviews, for people
// deciding: the public estimate page, the quote request form and the
// /reviews/<company> page (also the website widget). Data comes from the
// public care_public_reviews RPC; nothing shows until there's something to
// show, and each place can be turned off in Reviews > Widget.
import "./reviews-public.css";
import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export type PublicReviews = {
  company: string;
  logo_url: string | null;
  primary_color: string | null;
  accent_color: string | null;
  widget: boolean;
  estimates: boolean;
  quote_form: boolean;
  rating: number | null;
  review_count: number | null;
  review_url: string | null;
  reviews: { name: string; photo: string | null; rating: number | null; comment: string; date: string; source: string; reply: string | null }[];
};

export function usePublicReviews(slug: string | null | undefined) {
  const [data, setData] = useState<PublicReviews | null>(null);
  useEffect(() => {
    if (!slug) return;
    let live = true;
    supabase.rpc("care_public_reviews", { p_slug: slug }).then(({ data: d }) => {
      if (live) setData((d as PublicReviews) || null);
    });
    return () => {
      live = false;
    };
  }, [slug]);
  return data;
}

const shortName = (name: string) => {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] || "A customer";
  return `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
};

export function StarRow({ value, size = 16 }: { value: number | null | undefined; size?: number }) {
  const v = Math.max(0, Math.min(5, Number(value) || 0));
  return (
    <span className="rp-stars" style={{ fontSize: size }} role="img" aria-label={`${v.toFixed(1)} out of 5 stars`}>
      <span className="rp-stars-base">★★★★★</span>
      <span className="rp-stars-fill" style={{ width: `${(v / 5) * 100}%` }}>
        ★★★★★
      </span>
    </span>
  );
}

export function RatingBadge({ data }: { data: PublicReviews }) {
  if (!data.rating) return null;
  return (
    <div className="rp-badge">
      <span className="rp-g" aria-hidden="true">
        G
      </span>
      <span className="rp-badge-num">{Number(data.rating).toFixed(1)}</span>
      <StarRow value={data.rating} />
      {data.review_count ? <span className="rp-badge-count">{data.review_count} Google reviews</span> : <span className="rp-badge-count">on Google</span>}
    </div>
  );
}

export function ReviewCard({ r, clamp = true }: { r: PublicReviews["reviews"][number]; clamp?: boolean }) {
  return (
    <figure className="rp-card">
      <div className="rp-card-head">
        {r.photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- reviewer photos come from Google
          <img src={r.photo} alt="" className="rp-avatar" referrerPolicy="no-referrer" />
        ) : (
          <span className="rp-avatar">{(r.name || "?").charAt(0).toUpperCase()}</span>
        )}
        <figcaption>
          <b>{shortName(r.name)}</b>
          <small>
            <StarRow value={r.rating || 5} size={13} /> {r.source}
          </small>
        </figcaption>
      </div>
      <blockquote className={clamp ? "rp-clamp" : ""}>{r.comment}</blockquote>
    </figure>
  );
}

/** Rating + up to `limit` reviews; renders nothing when turned off or empty. */
export default function ReviewStrip({ slug, place, limit = 3, title }: { slug: string | null | undefined; place: "estimates" | "quote_form"; limit?: number; title?: string }) {
  const data = usePublicReviews(slug);
  if (!data || !data[place]) return null;
  const list = (data.reviews || []).slice(0, limit);
  if (!data.rating && !list.length) return null;
  return (
    <section className="rp-strip" aria-label={`What customers say about ${data.company}`}>
      <div className="rp-strip-head">
        <h3>{title || `What customers say about ${data.company}`}</h3>
        <RatingBadge data={data} />
      </div>
      {list.length > 0 && (
        <div className="rp-strip-list">
          {list.map((r, i) => (
            <ReviewCard key={i} r={r} />
          ))}
        </div>
      )}
    </section>
  );
}
