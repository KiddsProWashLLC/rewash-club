"use client";
// A company's public reviews page (/reviews/<company>) and, with ?embed=1
// (or inside an iframe), the website widget that public/reviews-widget.js
// loads. Shows the Google rating and the reviews the company chose to show
// (Reviews > Widget). Reports its height to the page around it so the
// widget grows to fit.
import "../../reviews-public.css";
import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { applyBrandColors } from "../../tenant-brand";
import { RatingBadge, ReviewCard, usePublicReviews } from "../../review-strip";

export default function PublicReviewsPage() {
  const { slug } = useParams<{ slug: string }>();
  const data = usePublicReviews(slug);
  const [embed, setEmbed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address
    setEmbed(params.get("embed") === "1" || window.self !== window.top);
  }, []);
  useEffect(() => {
    if (data) applyBrandColors({ primary_color: data.primary_color || "", accent_color: data.accent_color || "" });
  }, [data]);
  useEffect(() => {
    if (!embed || !ref.current || typeof ResizeObserver === "undefined") return;
    const send = () => window.parent?.postMessage({ type: "rewash-reviews-height", slug, height: Math.ceil(ref.current!.getBoundingClientRect().height) + 8 }, "*");
    const ro = new ResizeObserver(send);
    ro.observe(ref.current);
    send();
    return () => ro.disconnect();
  }, [embed, slug, data]);

  const off = data && !data.widget;
  return (
    <main className={`rp-widget${embed ? " rp-embed" : ""}`}>
      <div className="rp-widget-inner" ref={ref}>
        {!data ? (
          <p className="rp-attrib">Loading reviews…</p>
        ) : off ? (
          <p className="rp-attrib">{embed ? "" : "Reviews aren’t shown here right now."}</p>
        ) : (
          <>
            <div className="rp-widget-head">
              {!embed && <h1>{data.company} reviews</h1>}
              <RatingBadge data={data} />
              {data.review_url && (
                <a className="rp-write" href={data.review_url} target="_blank" rel="noreferrer">
                  Write a review
                </a>
              )}
            </div>
            {data.reviews.length > 0 ? (
              <div className="rp-widget-grid">
                {data.reviews.map((r, i) => (
                  <ReviewCard key={i} r={r} />
                ))}
              </div>
            ) : (
              !data.rating && <p className="rp-attrib">No reviews to show yet.</p>
            )}
            {data.rating ? <p className="rp-attrib">Rating from Google.</p> : null}
          </>
        )}
      </div>
    </main>
  );
}
