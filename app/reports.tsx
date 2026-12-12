"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Reports: one menu item for the numbers. Opens on six category tiles and the
// Overview (the old CEO dashboard: your chosen cards and goals). A tile opens a
// short list of reports, and a report shows one thing at a time: a date range,
// compare with the period before, one chart, a list you can tap into and CSV.
// The numbers come from app/reports-math.ts, read for this company only.
import { useEffect, useMemo, useState } from "react";
import { companyTimeZone } from "./company-time.mjs";
import { fetchAll } from "./fetch-all";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { Card, Empty, PageHead } from "./theme/ui";
import { openRecord } from "./admin-links";
import { useSubpage } from "./nav-stack";
import { estimateValue } from "./one-time-stats";
import CeoDashboard from "./ceo-dashboard";
import { DEFAULT_FEATURES, type BusinessFeatures } from "./business-features";
import {
  CATEGORIES,
  EMPTY_DATA,
  RANGE_OPTIONS,
  rangeFor,
  reportsFor,
  toCsv,
  type CategoryId,
  type Chart,
  type Column,
  type Data,
  type Fmt,
  type RangeId,
  type Report,
  type ReportResult,
  type Row,
  type Stat,
} from "./reports-math";
import "./ceo-dashboard.css";
import "./reports.css";

const dayKey = (value?: string | Date | null) =>
  value ? new Date(value).toLocaleDateString("en-CA", { timeZone: companyTimeZone() }) : "";
const shortDate = (key: string, year = false) =>
  key ? new Date(`${key}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) }) : "";
const moneyText = (n: number, cents: boolean) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });

/** One value, written the way people read it. big: headline numbers (no cents over $1,000). */
export function fmtValue(v: unknown, fmt: Fmt = "text", big = false): string {
  if (v == null || v === "" || (typeof v === "number" && !Number.isFinite(v))) return "–";
  const n = Number(v);
  switch (fmt) {
    case "money":
      return moneyText(n, !big || (Math.abs(n) < 1000 && Math.round(n * 100) % 100 !== 0));
    case "pct":
      return `${Math.round(n * 100)}%`;
    case "count":
      return Number.isInteger(n) ? n.toLocaleString() : n.toFixed(1);
    case "days":
      return `${n.toFixed(n < 10 ? 1 : 0)} days`;
    case "date":
      return shortDate(String(v), true);
    default:
      return typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(1)) : String(v);
  }
}

type View = { cat?: CategoryId; report?: string };
type Prefs = { range: RangeId; start: string; end: string; compare: boolean };

export default function Reports({
  organizationId,
  showToast,
  navigate,
  programName = "Service Plan",
  features = DEFAULT_FEATURES,
}: {
  organizationId: string;
  showToast: (s: string) => void;
  navigate: (section: string) => void;
  programName?: string;
  features?: BusinessFeatures;
}) {
  // Where you were and the dates you picked stay put when you switch screens.
  const viewKey = `rewash:reports-view:${organizationId}`;
  const [view, setViewState] = useState<View>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(viewKey) || "{}");
    } catch {
      return {};
    }
  });
  const [prefs, setPrefsState] = useState<Prefs>(() => {
    const fallback: Prefs = { range: "month", start: "", end: "", compare: false };
    try {
      return { ...fallback, ...JSON.parse(sessionStorage.getItem(`${viewKey}:prefs`) || "{}") };
    } catch {
      return fallback;
    }
  });
  const setView = (next: View) => {
    setViewState(next);
    sessionStorage.setItem(viewKey, JSON.stringify(next));
    document.querySelector(".content")?.scrollTo?.({ top: 0 });
    window.scrollTo?.({ top: 0 });
  };
  const setPrefs = (patch: Partial<Prefs>) =>
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      sessionStorage.setItem(`${viewKey}:prefs`, JSON.stringify(next));
      return next;
    });

  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState("");
  const needData = Boolean(view.cat);
  useEffect(() => {
    if (!needData || data) return;
    let stale = false;
    void loadReportData(organizationId).then(
      (d) => !stale && setData(d),
      (e) => !stale && setLoadError(e instanceof Error ? e.message : "Reports could not be loaded."),
    );
    return () => {
      stale = true;
    };
  }, [needData, data, organizationId]);

  const cat = CATEGORIES.find((c) => c.id === view.cat);
  const report = view.report ? reportsFor(features).find((r) => r.id === view.report) : undefined;
  // The phone's back swipe and the top bar's "‹ Back" step out one level.
  useSubpage("Reports", () => setView({}), { active: Boolean(cat) });
  useSubpage(cat?.title || "Reports", () => setView({ cat: view.cat }), { active: Boolean(cat && report) });

  if (cat && report?.run) {
    return (
      <ReportScreen
        report={report}
        data={data}
        error={loadError}
        prefs={prefs}
        setPrefs={setPrefs}
        programName={programName}
        navigate={navigate}
        showToast={showToast}
        back={() => setView({ cat: cat.id })}
        backLabel={cat.title}
      />
    );
  }
  if (cat) {
    const list = reportsFor(features, cat.id);
    return (
      <section className="admin-page ds-dashboard rp-page">
        <button className="ds-back ds-back-inline" type="button" onClick={() => setView({})}>
          <Icon name="back" size={16} /> Reports
        </button>
        <PageHead title={`${cat.title} reports`} subtitle={cat.help} />
        <div className="rp-list">
          {list.map((r) => (
            <button
              key={r.id}
              type="button"
              className="rp-list-item"
              onClick={() => (r.link ? navigate(r.link) : setView({ cat: cat.id, report: r.id }))}
            >
              <span>
                <b>{r.title}</b>
                <small>{r.help}</small>
              </span>
              {r.link ? <span className="rp-list-tag">Opens {r.title}</span> : <Headline report={r} data={data} prefs={prefs} />}
              <Icon name="chevron" size={18} />
            </button>
          ))}
        </div>
      </section>
    );
  }

  const tiles = CATEGORIES.map((c) => ({ ...c, count: reportsFor(features, c.id).filter((r) => !r.link).length })).filter((c) => c.count);
  return (
    <section className="admin-page ds-dashboard rp-page">
      <PageHead title="Reports" subtitle="Pick an area to dig into. Each report shows one thing at a time." />
      <div className="rp-tiles">
        {tiles.map((c) => (
          <button key={c.id} type="button" className="rp-tile" onClick={() => setView({ cat: c.id })}>
            <span className="rp-tile-icon">
              <Icon name={c.icon} size={20} />
            </span>
            <span className="rp-tile-text">
              <b>{c.title}</b>
              <small>{c.help}</small>
            </span>
            <span className="rp-tile-count">
              {c.count} {c.count === 1 ? "report" : "reports"} <Icon name="chevron" size={14} />
            </span>
          </button>
        ))}
      </div>
      <div className="rp-overview">
        <CeoDashboard
          organizationId={organizationId}
          features={features}
          showToast={showToast}
          navigate={navigate}
          programName={programName}
          title="Overview"
        />
      </div>
    </section>
  );
}

/** The main number of a report for the chosen dates, shown in the list once data has loaded. */
function Headline({ report, data, prefs }: { report: Report; data: Data | null; prefs: Prefs }) {
  if (!data || !report.run) return <span className="rp-list-value" />;
  const todayKey = dayKey(new Date());
  const r = rangeFor(prefs.range, todayKey, prefs);
  let stat: Stat | undefined;
  try {
    stat = report.run(data, r, { todayKey, dayKey, estimateValue }).stats[0];
  } catch {
    stat = undefined;
  }
  return <span className="rp-list-value">{stat ? fmtValue(stat.value, stat.fmt, true) : ""}</span>;
}

function ReportScreen({
  report,
  data,
  error,
  prefs,
  setPrefs,
  programName,
  navigate,
  showToast,
  back,
  backLabel,
}: {
  report: Report;
  data: Data | null;
  error: string;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  programName: string;
  navigate: (s: string) => void;
  showToast: (s: string) => void;
  back: () => void;
  backLabel: string;
}) {
  const todayKey = dayKey(new Date());
  const r = rangeFor(prefs.range, todayKey, prefs);
  const usesRange = report.mode === "range";
  const ctx = useMemo(() => ({ todayKey, dayKey, estimateValue, programName }), [todayKey, programName]);
  const result: ReportResult | null = useMemo(() => {
    if (!data || !report.run) return null;
    return report.run(data, r, ctx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, report, r.start, r.end, r.prevStart, r.prevEnd, ctx]);
  // Compare: the same report for the period before, drawn as gray bars.
  const prevChart = useMemo(() => {
    if (!data || !report.run || !prefs.compare || !usesRange) return null;
    const prev = report.run(data, { start: r.prevStart, end: r.prevEnd, prevStart: r.prevStart, prevEnd: r.prevEnd }, ctx);
    return prev.chart;
  }, [data, report, prefs.compare, usesRange, r.prevStart, r.prevEnd, ctx]);
  const compare = prefs.compare && usesRange;
  const periodText = usesRange
    ? `${shortDate(r.start, r.start.slice(0, 4) !== r.end.slice(0, 4))} to ${shortDate(r.end, true)}`
    : "As of today";
  const prevText = `${shortDate(r.prevStart, r.prevStart.slice(0, 4) !== r.prevEnd.slice(0, 4))} to ${shortDate(r.prevEnd, true)}`;

  const exportCsv = () => {
    if (!result) return;
    const csv = toCsv(result.columns, result.rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${report.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${usesRange ? `${r.start}-to-${r.end}` : todayKey}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Downloaded ${result.rows.length} ${result.rows.length === 1 ? "row" : "rows"}.`);
  };

  return (
    <section className="admin-page ds-dashboard rp-page rp-report">
      <button className="ds-back ds-back-inline" type="button" onClick={back}>
        <Icon name="back" size={16} /> {backLabel}
      </button>
      <PageHead
        title={report.title}
        subtitle={report.help}
        actions={
          <button className="ds-btn" type="button" onClick={exportCsv} disabled={!result || !result.rows.length}>
            Export CSV
          </button>
        }
      />
      <div className="rp-controls">
        {usesRange ? (
          <>
            <div className="ds-seg" role="group" aria-label="Dates">
              {RANGE_OPTIONS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={prefs.range === id}
                  onClick={() =>
                    setPrefs(
                      id === "custom" && !prefs.start
                        ? { range: id, start: `${todayKey.slice(0, 7)}-01`, end: todayKey }
                        : { range: id },
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            {prefs.range === "custom" && (
              <div className="rp-dates">
                <label>
                  From
                  <input type="date" className="ds-input" value={prefs.start} max={prefs.end || undefined} onChange={(e) => setPrefs({ start: e.target.value })} />
                </label>
                <label>
                  To
                  <input type="date" className="ds-input" value={prefs.end} min={prefs.start || undefined} onChange={(e) => setPrefs({ end: e.target.value })} />
                </label>
              </div>
            )}
            <label className="rp-compare">
              <input type="checkbox" checked={prefs.compare} onChange={(e) => setPrefs({ compare: e.target.checked })} />
              Compare with {prefs.range === "ytd" ? "last year" : prefs.range === "custom" ? "the period before" : "the month before"}
            </label>
          </>
        ) : (
          <span className="rp-asof">
            <Icon name="clock" size={15} /> Shows where things stand today
          </span>
        )}
        <span className="rp-period">
          {periodText}
          {compare && <small> · vs {prevText}</small>}
        </span>
      </div>

      {error ? (
        <Card>
          <Empty>{error}</Empty>
        </Card>
      ) : !result ? (
        <div className="admin-dashboard-loading">Working out your numbers…</div>
      ) : (
        <>
          <div className="rp-stats">
            {result.stats.map((s) => (
              <div className="rp-stat" key={s.label}>
                <small>{s.label}</small>
                <b>{fmtValue(s.value, s.fmt, true)}</b>
                {compare && s.prev !== undefined && <Delta stat={s} />}
              </div>
            ))}
          </div>
          {result.chart && (
            <Card className="rp-chart-card">
              <ChartView chart={result.chart} prev={compare ? prevChart : null} />
            </Card>
          )}
          <Card
            title={result.rows.length ? `${result.rows.length} ${result.rows.length === 1 ? "row" : "rows"}` : undefined}
            meta={result.rows.some((x) => x._open) ? "Tap a row to open it" : undefined}
            flush
          >
            {!result.rows.length ? (
              <Empty>{result.empty}</Empty>
            ) : (
              <Table columns={result.columns} rows={result.rows} open={(row) => row._open && openRecord(navigate, row._open)} />
            )}
          </Card>
          {result.note && <p className="rp-note">{result.note}</p>}
        </>
      )}
    </section>
  );
}

function Delta({ stat }: { stat: Stat }) {
  const cur = stat.value,
    prev = stat.prev;
  if (cur == null || prev == null) return <span className="rp-delta">No numbers to compare</span>;
  const diff = cur - prev;
  if (Math.abs(diff) < 1e-9) return <span className="rp-delta">Same as before</span>;
  const good = stat.lowerIsBetter ? diff < 0 : diff > 0;
  const abs = stat.fmt === "pct" ? `${Math.round(Math.abs(diff) * 100)} pts` : fmtValue(Math.abs(diff), stat.fmt, true);
  const pct = prev && stat.fmt !== "pct" ? ` (${Math.round((diff / Math.abs(prev)) * 100)}%)` : "";
  return (
    <span className={`rp-delta ${good ? "is-good" : "is-bad"}`}>
      <Icon name={diff > 0 ? "up" : "down"} size={12} /> {abs}
      {pct} vs before
    </span>
  );
}

// ---------------------------------------------------------------- chart

const niceMax = (n: number) => {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  const f = n / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
};

function ChartView({ chart, prev }: { chart: Chart; prev: Chart | null }) {
  const [hover, setHover] = useState<number | null>(null);
  if (chart.type === "bars") {
    const max = Math.max(1, ...chart.values);
    if (!chart.values.some(Boolean)) return <Empty>Nothing to chart for these dates.</Empty>;
    return (
      <div className="rp-hbars" role="img" aria-label={chart.labels.map((l, i) => `${l}: ${fmtValue(chart.values[i], chart.fmt)}`).join(", ")}>
        {chart.labels.map((label, i) => (
          <div className="rp-hbar" key={`${label}-${i}`}>
            <span className="rp-hbar-label" title={label}>
              {label}
            </span>
            <span className="rp-hbar-track">
              <i style={{ width: `${Math.max(chart.values[i] ? 1.5 : 0, (chart.values[i] / max) * 100)}%` }} />
            </span>
            <b>{fmtValue(chart.values[i], chart.fmt, true)}</b>
          </div>
        ))}
      </div>
    );
  }
  const series = [...chart.series];
  // Compare draws the period before in gray, only beside a one-line chart.
  if (prev?.type === "time" && chart.series.length === 1)
    series.push({ name: "Period before", tone: "prev", values: chart.labels.map((_, i) => prev.series[0]?.values[i] || 0) });
  let max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  // Counts get whole-number gridlines (no "0.5 visits").
  if (chart.fmt === "count") max = Math.max(2, Math.ceil(max / 2) * 2);
  const n = chart.labels.length;
  const every = Math.max(1, Math.ceil(n / 7));
  if (!series.some((s) => s.values.some(Boolean))) return <Empty>Nothing to chart for these dates.</Empty>;
  return (
    <div className="rp-chart">
      {series.length > 1 && (
        <div className="rp-legend">
          {series.map((s, i) => (
            <span key={s.name}>
              <i className={`tone-${s.tone || (i ? "second" : "main")}`} /> {s.name}
            </span>
          ))}
        </div>
      )}
      <div className="rp-plot" onMouseLeave={() => setHover(null)}>
        <div className="rp-grid" aria-hidden="true">
          {[1, 0.5, 0].map((f) => (
            <span key={f} style={{ bottom: `${f * 100}%` }}>
              <small>{fmtValue(max * f, chart.fmt, true)}</small>
            </span>
          ))}
        </div>
        <div className="rp-cols" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {chart.labels.map((label, i) => (
            <button
              type="button"
              key={`${label}-${i}`}
              className={`rp-col${hover === i ? " is-hover" : ""}`}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              onClick={() => setHover(hover === i ? null : i)}
              aria-label={`${label}: ${series.map((s) => `${s.name} ${fmtValue(s.values[i], chart.fmt)}`).join(", ")}`}
            >
              <div className="rp-col-bars">
                {series.map((s, k) => (
                  <i
                    key={s.name}
                    className={`tone-${s.tone || (k ? "second" : "main")}`}
                    style={{ height: `${s.values[i] ? Math.max(1.5, (s.values[i] / max) * 100) : 0}%` }}
                  />
                ))}
              </div>
              {(i % every === 0 || n <= 7) && <small className="rp-col-label">{label}</small>}
              {hover === i && (
                <div className={`rp-tip${i > n / 2 ? " is-left" : ""}`} role="tooltip">
                  <b>{label}</b>
                  {series.map((s, k) => (
                    <span key={s.name}>
                      <i className={`tone-${s.tone || (k ? "second" : "main")}`} /> {s.name}
                      <em>{fmtValue(s.values[i], chart.fmt)}</em>
                    </span>
                  ))}
                </div>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- table

const isNum = (c: Column) => ["money", "count", "pct", "days"].includes(c.fmt || "");

function Table({ columns, rows, open }: { columns: Column[]; rows: Row[]; open: (row: Row) => void }) {
  const [limit, setLimit] = useState(50);
  const shown = rows.slice(0, limit);
  // Phones get a simple list: the name on top, the rest underneath, the last number on the right.
  const main = columns.find((c) => !c.fmt || c.fmt === "text") || columns[0];
  const value = columns.find((c) => c.primary) || [...columns].reverse().find(isNum);
  const rest = columns.filter((c) => c !== main && c !== value);
  return (
    <>
      <div className="ds-table-wrap rp-table">
        <table className="ds-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={isNum(c) ? "ds-num" : undefined}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, i) => (
              <tr
                key={i}
                className={row._open ? "ds-clickable" : undefined}
                onClick={row._open ? () => open(row) : undefined}
                tabIndex={row._open ? 0 : undefined}
                onKeyDown={row._open ? (e) => e.key === "Enter" && open(row) : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={isNum(c) ? "ds-num" : undefined}>
                    {c === main ? <b>{fmtValue(row[c.key], c.fmt)}</b> : fmtValue(row[c.key], c.fmt)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="rp-mlist">
        {shown.map((row, i) => (
          <li key={i}>
            <button type="button" disabled={!row._open} onClick={() => open(row)}>
              <span>
                <b>{fmtValue(row[main.key], main.fmt)}</b>
                <small>
                  {rest
                    .map((c) => (row[c.key] == null || row[c.key] === "" ? "" : `${isNum(c) ? `${c.label}: ` : ""}${fmtValue(row[c.key], c.fmt)}`))
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </span>
              {value && <em>{fmtValue(row[value.key], value.fmt)}</em>}
              {row._open && <Icon name="chevron" size={16} />}
            </button>
          </li>
        ))}
      </ul>
      {rows.length > limit && (
        <div className="rp-more">
          <button className="ds-btn ds-btn-sm" type="button" onClick={() => setLimit(limit + 100)}>
            Show more ({rows.length - limit} left)
          </button>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- data

/** Reads everything reports need, for this company only. A table that isn't set up yet just counts as empty. */
async function loadReportData(organizationId: string): Promise<Data> {
  const org = (q: any) => q.eq("organization_id", organizationId);
  const viaMember = (q: any) => q.eq("members.organization_id", organizationId);
  const list = async (build: () => any) => {
    const { data, error } = await fetchAll(build);
    return error ? [] : data || [];
  };
  const [
    members, agreements, visits, payments, invoices, estimates, jobs, leads, history, plans,
    properties, profiles, campaigns, prefs, reviews, requests, technicians,
  ] = await Promise.all([
    list(() => org(db.from("members").select("*")).order("id")),
    list(() => viaMember(db.from("service_agreements").select("*,members!inner(organization_id,status)")).order("id")),
    list(() => viaMember(db.from("visits").select("id,member_id,status,scheduled_start,completed_at,updated_at,technician_name,members!inner(organization_id)")).order("id")),
    list(() => org(db.from("payments").select("*")).order("id")),
    list(() => org(db.from("invoices").select("*")).order("id")),
    list(() => org(db.from("estimates").select("*")).order("id")),
    list(() => org(db.from("jobs").select("*")).order("id")),
    list(() => org(db.from("leads").select("*")).order("id")),
    list(() => org(db.from("member_status_history").select("member_id,old_status,new_status,changed_at")).order("changed_at")),
    list(() => org(db.from("service_plans").select("id,name")).order("id")),
    list(() => viaMember(db.from("properties").select("id,member_id,city,state,is_primary,members!inner(organization_id)")).order("id")),
    list(() => org(db.from("customer_profiles").select("member_id,lead_source")).order("member_id")),
    list(() => org(db.from("marketing_campaigns").select("*")).order("id")),
    list(() => org(db.from("customer_communication_preferences").select("member_id,marketing_sms_status,marketing_sms_at,marketing_email_status,marketing_email_at")).order("member_id")),
    list(() => org(db.from("reviews").select("*")).order("id")),
    list(() => org(db.from("review_requests").select("id,sent_count,last_sent_at,created_at,clicked_at,reviewed_at")).order("id")),
    list(() => org(db.from("technicians").select("id,full_name,active")).order("id")),
  ]);
  return {
    ...EMPTY_DATA,
    members, agreements, visits, payments, invoices, estimates, jobs, leads, history, plans,
    properties, profiles, campaigns, prefs, reviews, requests, technicians,
  };
}
