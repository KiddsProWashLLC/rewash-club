"use client";
// Admin views of how often members use their portal: the "Portal" column on
// Members and the "Portal use" card on a member's page.
import { useEffect, useState } from "react";
import { Card } from "./theme/ui";
import "./portal-usage.css";
import {
  agoText,
  loadPortalSessions,
  portalBucket,
  portalLine,
  sessionMinutes,
  type PortalSession,
  type PortalUsage,
} from "./portal-usage";

const SHORT: Record<string, string> = {
  active: "Active",
  quiet: "Not lately",
  never: "Never opened",
  "no-login": "No login",
};

export function PortalCell({ usage }: { usage?: PortalUsage | null }) {
  const bucket = portalBucket(usage),
    line = portalLine(usage);
  return (
    <span className="pu-cell">
      <span className={`ds-pill ds-pill-${line.tone}`}>{SHORT[bucket]}</span>
      {usage?.last_open_at && <small>{line.text}</small>}
    </span>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function MemberPortalCard({
  memberId,
  usage,
  firstName,
}: {
  memberId: string;
  usage: PortalUsage | null;
  firstName?: string;
}) {
  const [sessions, setSessions] = useState<PortalSession[] | null>(null);
  useEffect(() => {
    let live = true;
    void loadPortalSessions(memberId).then((rows) => live && setSessions(rows));
    return () => {
      live = false;
    };
  }, [memberId]);
  const bucket = portalBucket(usage),
    name = firstName || "This member";
  const summary =
    bucket === "no-login"
      ? `${name} hasn't set up a portal login yet. "Send password setup" in the ⋯ menu at the top emails them a link.`
      : bucket === "never"
        ? `${name} has a login but hasn't opened the portal since tracking started.`
        : bucket === "quiet"
          ? `${name} hasn't opened the portal in the last 30 days.`
          : `${name} opened the portal ${usage!.opens_30d} ${usage!.opens_30d === 1 ? "time" : "times"} in the last 30 days.`;
  return (
    <Card
      title="Portal use"
      meta={<span className={`ds-pill ds-pill-${portalLine(usage).tone}`}>{SHORT[bucket]}</span>}
    >
      <div className="ds-card-body pu-body">
        <p className="ds-note">{summary}</p>
        <dl className="ds-kv pu-kv">
          <div>
            <dt>Last opened</dt>
            <dd>{usage?.last_open_at ? agoText(usage.last_open_at) : "Never"}</dd>
          </div>
          <div>
            <dt>Opens, last 30 days</dt>
            <dd>
              {usage?.opens_30d ?? 0}
              {usage?.app_opens_30d ? <small> ({usage.app_opens_30d} in the iPhone app)</small> : null}
            </dd>
          </div>
          <div>
            <dt>Time in portal, 30 days</dt>
            <dd>{usage?.minutes_30d ? `${usage.minutes_30d} min` : "—"}</dd>
          </div>
          <div>
            <dt>Opens, all time</dt>
            <dd>
              {usage?.opens_total ?? 0}
              {usage?.first_open_at ? <small> since {new Date(usage.first_open_at).toLocaleDateString()}</small> : null}
            </dd>
          </div>
          <div>
            <dt>Last sign-in</dt>
            <dd>{usage?.last_sign_in_at ? agoText(usage.last_sign_in_at) : "Never"}</dd>
          </div>
        </dl>
        {sessions && sessions.length > 0 && (
          <>
            <h3 className="ds-section-title">Recent times in the portal</h3>
            <ul className="pu-sessions">
              {sessions.map((s) => (
                <li key={s.id}>
                  <b>{when(s.started_at)}</b>
                  <small>
                    {sessionMinutes(s)} min
                    {s.source === "app" ? " · iPhone app" : ""}
                    {s.pages.length ? ` · ${s.pages.join(", ")}` : ""}
                  </small>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Card>
  );
}
