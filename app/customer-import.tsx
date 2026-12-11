"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Import customers from a spreadsheet (a Jobber, Housecall Pro, Square or
// QuickBooks export, or any CSV). Four steps: pick the file, match columns,
// review (ready / already on file / repeated / needs fixing), import. Each
// import is saved with the customers it added so it can be undone.
// History needs supabase/migrations/20270103140000_customer_imports.sql; until
// that's run, imports still work and undo is kept on this device.
import "./customer-import.css";
import { useEffect, useMemo, useRef, useState } from "react";
import DrawerBack from "./drawer-back";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { StatusPill } from "./theme/ui";
import { emptyNewExtras, saveNewCustomerExtras, useLeadSources } from "./customer-profile";
import { markOneTimeCustomer, saveSquareFeet } from "./sales-shared";
import {
  IMPORT_FIELDS,
  fillInChanges,
  guessMapping,
  readTable,
  reviewRows,
  toCsv,
  type ReviewedRow,
} from "../supabase/functions/_shared/customer-import.mjs";

export const IMPORT_SQL = "supabase/migrations/20270103140000_customer_imports.sql";

type Props = {
  organizationId: string;
  everyone: any[];
  showToast: (s: string) => void;
  onClose: () => void;
  onImported: () => void;
};

type Step = "upload" | "map" | "review" | "running" | "done";
type Result = { added: string[]; updated: string[]; failed: { row: ReviewedRow; reason: string }[]; skipped: ReviewedRow[]; missed: string[]; historySaved: boolean };

const STATUS_LABEL: Record<ReviewedRow["status"], string> = {
  ready: "Ready to add",
  existing: "Already on file",
  repeat: "Repeated in file",
  problem: "Needs fixing",
};
const STATUS_TONE: Record<ReviewedRow["status"], "ok" | "info" | "warn" | "bad"> = { ready: "ok", existing: "info", repeat: "warn", problem: "bad" };
const PREVIEW_LIMIT = 100;
const nameOf = (c: any) => [c.first_name, c.last_name].filter(Boolean).join(" ") || c.company || "No name";
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

async function staffName() {
  const { data } = await db.auth.getUser();
  const u = data?.user;
  return String(u?.user_metadata?.full_name || u?.user_metadata?.name || u?.email || "").trim() || null;
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Runs fn over items, a few at a time, reporting progress. */
async function eachLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>, progress: (done: number) => void) {
  let next = 0,
    done = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
      progress(++done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

const chunks = <T,>(list: T[], size = 150) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

/* ------------------------------------------------------------------ */
/* Import history (database, or this device until the SQL is run)     */
/* ------------------------------------------------------------------ */

type ImportRecord = {
  id: string;
  file_name: string;
  created_at: string;
  created_by_name?: string | null;
  added_ids: string[];
  updated_ids: string[];
  counts: Record<string, number>;
  undone_at?: string | null;
  undone_count?: number | null;
  local?: boolean;
};
const localKey = (org: string) => `rewash:customer-imports:${org}`;
const readLocal = (org: string): ImportRecord[] => {
  try {
    return JSON.parse(localStorage.getItem(localKey(org)) || "[]");
  } catch {
    return [];
  }
};
const writeLocal = (org: string, list: ImportRecord[]) => localStorage.setItem(localKey(org), JSON.stringify(list.slice(0, 20)));
const missingTable = (msg = "") => /customer_imports|schema cache|does not exist/i.test(msg);

function useImportHistory(organizationId: string) {
  const [list, setList] = useState<ImportRecord[]>([]),
    [needsSql, setNeedsSql] = useState(false),
    [key, setKey] = useState(0);
  useEffect(() => {
    let live = true;
    db.from("customer_imports")
      .select("*")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(20)
      .then(({ data, error }) => {
        if (!live) return;
        setNeedsSql(Boolean(error && missingTable(error.message)));
        const local = readLocal(organizationId).map((r) => ({ ...r, local: true }));
        setList([...(data || []), ...local].sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at))));
      });
    return () => {
      live = false;
    };
  }, [organizationId, key]);
  return { list, needsSql, refresh: () => setKey((k) => k + 1) };
}

async function saveImportRecord(organizationId: string, rec: Omit<ImportRecord, "id" | "created_at">): Promise<boolean> {
  const { error } = await db.from("customer_imports").insert({ organization_id: organizationId, ...rec, created_by_name: await staffName() });
  if (!error) return true;
  const local: ImportRecord = { ...rec, id: `local-${Date.now()}`, created_at: new Date().toISOString(), local: true };
  writeLocal(organizationId, [local, ...readLocal(organizationId)]);
  return false;
}

/**
 * Deletes the customers an import added, except anyone who has had work
 * since (estimates, jobs, invoices, plans or visits). Returns how many were
 * removed and how many were kept.
 */
async function undoImport(organizationId: string, rec: ImportRecord) {
  const ids = rec.added_ids || [];
  const busy = new Set<string>();
  for (const table of ["estimates", "jobs", "invoices", "service_agreements", "visits"]) {
    for (const part of chunks(ids)) {
      const { data, error } = await db.from(table).select("member_id").in("member_id", part);
      // If we can't check a table, keep everyone in this part to be safe.
      if (error) part.forEach((id) => busy.add(id));
      else (data || []).forEach((r: any) => busy.add(String(r.member_id)));
    }
  }
  const remove = ids.filter((id) => !busy.has(id));
  let removed = 0;
  for (const part of chunks(remove)) {
    const { data, error } = await db.from("members").delete().in("id", part).eq("organization_id", organizationId).select("id");
    if (error) return { removed, kept: ids.length - removed, error: error.message };
    removed += data?.length || 0;
  }
  const stamp = { undone_at: new Date().toISOString(), undone_count: removed };
  if (rec.local) writeLocal(organizationId, readLocal(organizationId).map((r) => (r.id === rec.id ? { ...r, ...stamp } : r)));
  else await db.from("customer_imports").update(stamp).eq("id", rec.id);
  return { removed, kept: ids.length - removed, error: "" };
}

/* ------------------------------------------------------------------ */
/* The screen                                                          */
/* ------------------------------------------------------------------ */

export default function CustomerImport({ organizationId, everyone, showToast, onClose, onImported }: Props) {
  const [step, setStep] = useState<Step>("upload"),
    [fileName, setFileName] = useState(""),
    [table, setTable] = useState<{ headers: string[]; rows: string[][] }>({ headers: [], rows: [] }),
    [mapping, setMapping] = useState<string[]>([]),
    [pasting, setPasting] = useState(false),
    [pasted, setPasted] = useState(""),
    [dragging, setDragging] = useState(false),
    [existingMode, setExistingMode] = useState<"skip" | "fill">("skip"),
    [tagAll, setTagAll] = useState("Imported"),
    [sourceAll, setSourceAll] = useState(""),
    [filter, setFilter] = useState<ReviewedRow["status"] | "all">("all"),
    [progress, setProgress] = useState({ done: 0, total: 0 }),
    [result, setResult] = useState<Result | null>(null),
    [undoing, setUndoing] = useState(""),
    // Who's on file when the file was picked; stays put while the list reloads after importing.
    [people, setPeople] = useState<any[]>(everyone || []);
  const fileInput = useRef<HTMLInputElement>(null);
  const history = useImportHistory(organizationId);
  const leadSources = useLeadSources(organizationId);
  const running = step === "running";

  const close = () => {
    if (running) return showToast("Hang on until the import finishes.");
    onClose();
  };

  const load = (name: string, text: string) => {
    const t = readTable(text);
    if (!t.headers.length || !t.rows.length) return showToast("That file looks empty. The first row should be column names, with one customer per row below it.");
    setFileName(name);
    setPeople(everyone || []);
    setTable(t);
    setMapping(guessMapping(t.headers));
    setResult(null);
    setFilter("all");
    setStep("map");
  };
  const pickFile = (file?: File | null) => {
    if (!file) return;
    if (/\.(xlsx|xls|numbers)$/i.test(file.name))
      return showToast("Save the spreadsheet as CSV first (File, Save As or Download, then CSV), then pick that file.");
    if (file.size > 15 * 1024 * 1024) return showToast("That file is over 15 MB. Split it into smaller files.");
    const reader = new FileReader();
    reader.onload = () => load(file.name, String(reader.result || ""));
    reader.onerror = () => showToast("That file couldn't be read. Try saving it as CSV again.");
    reader.readAsText(file);
  };

  const reviewed = useMemo(() => (step === "upload" ? [] : reviewRows(table.rows, mapping, people)), [step, table, mapping, people]);
  const counts = useMemo(() => {
    const c = { ready: 0, existing: 0, repeat: 0, problem: 0 };
    reviewed.forEach((r) => c[r.status]++);
    return c;
  }, [reviewed]);
  const mapped = new Set(mapping.filter(Boolean));
  const hasName = mapped.has("first_name") || mapped.has("last_name") || mapped.has("full_name") || mapped.has("company");
  const hasStreet = mapped.has("address") || mapped.has("full_address");
  const missingColumns = [!hasName && "a name", !mapped.has("email") && "email", !hasStreet && "street address"].filter(Boolean) as string[];

  const setColumn = (i: number, field: string) =>
    setMapping((m) => m.map((f, j) => (j === i ? field : field && f === field && !["notes", "tags"].includes(field) ? "" : f)));

  const fixRowsCsv = (rows: { row: ReviewedRow; reason: string }[]) =>
    toCsv(
      table.headers,
      rows.map((x) => x.row.row),
      rows.map((x) => x.reason),
    );
  const problemsCsv = () =>
    fixRowsCsv(
      reviewed
        .filter((r) => r.status === "problem" || r.status === "repeat")
        .map((r) => ({ row: r, reason: r.status === "repeat" ? `Same person as row ${r.repeatOf! + 2}` : r.problems.join("; ") })),
    );
  const baseName = fileName.replace(/\.[^.]+$/, "") || "customers";

  /* ---------------- run the import ---------------- */
  const run = async () => {
    const ready = reviewed.filter((r) => r.status === "ready");
    const existing = existingMode === "fill" ? reviewed.filter((r) => r.status === "existing") : [];
    if (!ready.length && !existing.length) return showToast("There's no one to add. Fix the rows that need it, or choose to fill in people already on file.");
    setStep("running");
    setProgress({ done: 0, total: ready.length + existing.length });
    const known = new Set(people.map((m: any) => String(m.id)));
    const out: Result = { added: [], updated: [], failed: [], skipped: [], missed: [], historySaved: false };
    const missed = new Set<string>();
    const extraTag = tagAll.trim();
    const tagsFor = (c: any) => (extraTag && !c.tags.some((t: string) => t.toLowerCase() === extraTag.toLowerCase()) ? [...c.tags, extraTag] : c.tags);
    let doneCount = 0;
    const tick = () => setProgress((p) => ({ ...p, done: ++doneCount }));

    await eachLimited(
      ready,
      4,
      async (r) => {
        const c = r.customer;
        const { data, error } = await db.rpc("care_admin_create_member", {
          p_email: c.email,
          p_first_name: c.first_name,
          p_last_name: c.last_name,
          p_phone: c.phone,
          p_address: c.address,
          p_city: c.city,
          p_state: c.state,
          p_postal_code: c.zip,
        });
        if (error || !data) {
          const msg = error?.message || "unknown error";
          out.failed.push({ row: r, reason: /unique|duplicate/i.test(msg) ? "Someone already uses that email" : msg });
          return;
        }
        const id = String(data);
        // The email belonged to someone already on file: never relabel or undo them.
        if (known.has(id)) {
          out.skipped.push(r);
          return;
        }
        known.add(id);
        out.added.push(id);
        await markOneTimeCustomer(id);
        if (c.square_feet) {
          const { data: p } = await db.from("properties").select("id").eq("member_id", id).limit(1).maybeSingle();
          if (p?.id) await saveSquareFeet(p.id, c.square_feet);
        }
        const problems = await saveNewCustomerExtras(organizationId, id, {
          ...emptyNewExtras(),
          company_name: c.company,
          lead_source: c.lead_source || sourceAll,
          tags: tagsFor(c),
          billing_same: !c.billing,
          billing_address_line1: c.billing?.address || "",
          billing_city: c.billing?.city || "",
          billing_state: c.billing?.state || "",
          billing_postal_code: c.billing?.zip || "",
          gate_code: c.gate_code,
          note: c.notes,
        });
        if (problems) problems.split(", ").forEach((p) => missed.add(p.replace(/ \(.*$/, "")));
      },
      tick,
    );

    if (existing.length) {
      const ids = existing.map((r) => String(r.match.id));
      const profiles = new Map<string, any>();
      for (const part of chunks(ids)) {
        const { data } = await db.from("customer_profiles").select("*").in("member_id", part);
        (data || []).forEach((p: any) => profiles.set(String(p.member_id), p));
      }
      const author = await staffName();
      await eachLimited(
        existing,
        4,
        async (r) => {
          const person = r.match;
          const c = { ...r.customer, tags: tagsFor(r.customer), lead_source: r.customer.lead_source || sourceAll };
          const ch = fillInChanges(person, profiles.get(String(person.id)), c);
          let changed = false;
          if (ch.member.phone) {
            const { error } = await db.from("members").update(ch.member).eq("id", person.id);
            if (!error) changed = true;
          }
          if (Object.keys(ch.profile).length) {
            const { error } = await db
              .from("customer_profiles")
              .upsert({ organization_id: organizationId, member_id: person.id, ...ch.profile, updated_at: new Date().toISOString() }, { onConflict: "member_id" });
            if (error) missed.add("lead source, tags and company (database update needed)");
            else changed = true;
          }
          if (ch.addAddress) {
            const { error } = await db.rpc("care_admin_add_property", {
              p_member_id: person.id,
              p_label: "From import",
              p_address: c.address,
              p_city: c.city,
              p_state: c.state,
              p_postal_code: c.zip,
              p_square_feet: c.square_feet,
              p_gate_code: c.gate_code || null,
              p_access_notes: null,
              p_make_primary: false,
            });
            if (!error) changed = true;
          }
          if (ch.note) {
            const { error } = await db
              .from("customer_notes")
              .insert({ organization_id: organizationId, member_id: person.id, body: ch.note, created_by_name: author });
            if (!error) changed = true;
          }
          if (changed) out.updated.push(String(person.id));
          else out.skipped.push(r);
        },
        tick,
      );
    } else out.skipped.push(...reviewed.filter((r) => r.status === "existing"));

    // New lead sources from the file join the company's list.
    const sources = new Set(leadSources.sources.map((s) => s.toLowerCase()));
    const fresh = [...new Set(reviewed.map((r) => r.customer.lead_source).filter((s) => s && !sources.has(s.toLowerCase())))];
    if (fresh.length && out.added.length + out.updated.length) await leadSources.save([...leadSources.sources, ...fresh]);

    out.missed = [...missed];
    out.historySaved =
      out.added.length + out.updated.length > 0
        ? await saveImportRecord(organizationId, {
            file_name: fileName,
            added_ids: out.added,
            updated_ids: out.updated,
            counts: {
              rows: reviewed.length,
              added: out.added.length,
              updated: out.updated.length,
              skipped: out.skipped.length + counts.repeat,
              problems: counts.problem,
              failed: out.failed.length,
            },
          })
        : true;
    setResult(out);
    setStep("done");
    history.refresh();
    onImported();
  };

  const undo = async (rec: ImportRecord) => {
    if (!window.confirm(`Remove the ${plural(rec.added_ids.length, "customer")} this import added? Anyone who has an estimate, job, invoice or plan since is kept. Details filled in on people already on file stay.`)) return;
    setUndoing(rec.id);
    const r = await undoImport(organizationId, rec);
    setUndoing("");
    history.refresh();
    onImported();
    if (r.error) return showToast(`Undo stopped partway: ${r.error}. ${plural(r.removed, "customer")} removed.`);
    showToast(`${plural(r.removed, "customer")} removed.${r.kept ? ` ${plural(r.kept, "customer")} kept because they have work since or were already gone.` : ""}`);
    if (result) {
      setResult(null);
      setStep("upload");
    }
  };

  /* ---------------- views ---------------- */
  const shown = reviewed.filter((r) => filter === "all" || r.status === filter);
  const steps: [Step[], string][] = [
    [["upload"], "File"],
    [["map"], "Match columns"],
    [["review"], "Review"],
    [["running", "done"], "Import"],
  ];
  const stepIndex = steps.findIndex(([s]) => s.includes(step));

  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={close} />
      <section className="ds-modal ci-sheet" role="dialog" aria-modal="true" aria-labelledby="ci-title">
        <div className="ds-modal-head">
          <div>
            <h2 id="ci-title">Import customers</h2>
            <ol className="ci-steps" aria-label="Steps">
              {steps.map(([, label], i) => (
                <li key={label} className={i === stepIndex ? "on" : i < stepIndex ? "done" : ""}>
                  {i < stepIndex ? <Icon name="check" size={13} /> : <span>{i + 1}</span>}
                  {label}
                </li>
              ))}
            </ol>
          </div>
          <button className="ds-btn ds-btn-ghost ds-btn-sm ci-sheet-close" onClick={close} aria-label="Close">
            <DrawerBack close={close} />
          </button>
        </div>

        {step === "upload" && (
          <div className="ci-body">
            <p className="ci-lead">
              Bring your customer list from Jobber, Housecall Pro, Square, QuickBooks or any spreadsheet. They&apos;re added to Customers as one-time
              customers, with no portal invite and no texts or emails sent.
            </p>
            {pasting ? (
              <div className="ci-paste">
                <label className="ds-field">
                  Paste rows from Excel or Google Sheets, with the column names in the first row
                  <textarea rows={9} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={"First name\tLast name\tEmail\tPhone\tAddress\tCity\tState\tZIP"} />
                </label>
                <div className="ds-form-actions">
                  <button className="ds-btn ds-btn-primary" disabled={!pasted.trim()} onClick={() => load("Pasted rows", pasted)}>
                    Continue
                  </button>
                  <button className="ds-btn ds-btn-ghost" onClick={() => setPasting(false)}>
                    Upload a file instead
                  </button>
                </div>
              </div>
            ) : (
              <>
                <button
                  className={`ci-drop${dragging ? " over" : ""}`}
                  onClick={() => fileInput.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    pickFile(e.dataTransfer.files?.[0]);
                  }}
                >
                  <Icon name="members" size={26} />
                  <b>Choose a CSV file</b>
                  <span>or drag it here</span>
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".csv,.tsv,.txt,text/csv,text/plain"
                  hidden
                  onChange={(e) => {
                    pickFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <button className="ds-link ci-paste-link" onClick={() => setPasting(true)}>
                  Or paste rows from a spreadsheet
                </button>
              </>
            )}
            <details className="ci-help">
              <summary>How to get the file</summary>
              <ul>
                <li><b>Jobber:</b> Clients, then More Actions, then Export Clients (CSV).</li>
                <li><b>Housecall Pro:</b> Customers, then the export button at the top of the list.</li>
                <li><b>Excel or Numbers:</b> File, Save As (or Export To), then CSV.</li>
                <li><b>Google Sheets:</b> File, Download, then Comma-separated values (.csv).</li>
              </ul>
              <p>Each customer needs a name, an email and a street address. Rows missing one are set aside so you can fix and import them later.</p>
            </details>
            <ImportHistory list={history.list} needsSql={history.needsSql} undoing={undoing} onUndo={undo} />
          </div>
        )}

        {step === "map" && (
          <div className="ci-body">
            <p className="ci-lead">
              <b>{fileName}</b> has {plural(table.rows.length, "row")}. We matched the columns we recognized. Check them, and pick &quot;Don&apos;t import&quot; for
              anything you don&apos;t need.
            </p>
            {missingColumns.length > 0 && (
              <p className="sales-warn">Match a column for {missingColumns.join(", ")}. Customers need a name, an email and a street address.</p>
            )}
            <div className="ci-map">
              {table.headers.map((h, i) => {
                const samples = table.rows.map((r) => r[i]).filter(Boolean).slice(0, 2);
                return (
                  <div key={`${h}-${i}`} className={`ci-map-row${mapping[i] ? "" : " off"}`}>
                    <div className="ci-map-col">
                      <b>{h}</b>
                      <span>{samples.length ? samples.map((s) => (s.length > 40 ? `${s.slice(0, 40)}…` : s)).join(" · ") : "Empty"}</span>
                    </div>
                    <Icon name="chevron" size={16} />
                    <select aria-label={`${h} goes to`} value={mapping[i] || ""} onChange={(e) => setColumn(i, e.target.value)}>
                      <option value="">Don&apos;t import</option>
                      {IMPORT_FIELDS.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
            <div className="ds-form-actions ds-sticky-actions">
              <button className="ds-btn ds-btn-primary" disabled={missingColumns.length > 0} onClick={() => setStep("review")}>
                Review {plural(table.rows.length, "customer")}
              </button>
              <button className="ds-btn ds-btn-ghost" onClick={() => setStep("upload")}>
                Pick another file
              </button>
            </div>
          </div>
        )}

        {step === "review" && (
          <div className="ci-body">
            <div className="ci-counts">
              {(["ready", "existing", "repeat", "problem"] as const).map((s) => (
                <button key={s} className={`ci-count tone-${STATUS_TONE[s]}${filter === s ? " on" : ""}`} onClick={() => setFilter(filter === s ? "all" : s)} aria-pressed={filter === s}>
                  <b>{counts[s].toLocaleString("en-US")}</b>
                  <span>{STATUS_LABEL[s]}</span>
                </button>
              ))}
            </div>
            <div className="ci-options">
              {counts.existing > 0 && (
                <div className="ds-field">
                  People already on file ({counts.existing})
                  <div className="ds-seg" role="group" aria-label="People already on file">
                    <button aria-pressed={existingMode === "skip"} onClick={() => setExistingMode("skip")}>Skip them</button>
                    <button aria-pressed={existingMode === "fill"} onClick={() => setExistingMode("fill")}>Fill in what&apos;s missing</button>
                  </div>
                  <small className="ds-note">
                    {existingMode === "fill"
                      ? "Adds a blank phone, company, lead source, new tags, a new address and the notes. Nothing they have is changed."
                      : "Matched by email, mobile phone, or name and street. They're left exactly as they are."}
                  </small>
                </div>
              )}
              <label className="ds-field">
                Tag everyone in this import
                <input value={tagAll} placeholder="No tag" onChange={(e) => setTagAll(e.target.value)} />
                <small className="ds-note">Makes them easy to find or send a campaign to later.</small>
              </label>
              <label className="ds-field">
                Lead source when the file has none
                <select value={sourceAll} onChange={(e) => setSourceAll(e.target.value)}>
                  <option value="">Leave blank</option>
                  {leadSources.sources.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            </div>
            {counts.problem + counts.repeat > 0 && (
              <p className="ci-fixnote">
                {plural(counts.problem + counts.repeat, "row")} won&apos;t be imported.{" "}
                <button className="ds-link" onClick={() => download(`${baseName}-to-fix.csv`, problemsCsv())}>
                  Download them to fix
                </button>{" "}
                and import that file when you&apos;re done.
              </p>
            )}
            <div className="ds-table-wrap ci-table">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Customer</th>
                    <th>Contact</th>
                    <th>Address</th>
                    <th>What happens</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, PREVIEW_LIMIT).map((r) => {
                    const c = r.customer;
                    return (
                      <tr key={r.index}>
                        <td className="ci-rownum">{r.index + 2}</td>
                        <td>
                          <b>{nameOf(c)}</b>
                          {c.company && c.company !== nameOf(c) && <span className="ds-cell-sub">{c.company}</span>}
                          {(c.tags.length > 0 || c.lead_source) && <span className="ds-cell-sub">{[c.lead_source, ...c.tags].filter(Boolean).join(" · ")}</span>}
                        </td>
                        <td>
                          {c.email || <span className="ci-missing">No email</span>}
                          <span className="ds-cell-sub">{c.phone || "No mobile phone"}</span>
                        </td>
                        <td>
                          {c.address || <span className="ci-missing">No street</span>}
                          <span className="ds-cell-sub">{[c.city, [c.state, c.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</span>
                        </td>
                        <td>
                          <StatusPill status={r.status} label={STATUS_LABEL[r.status]} tone={STATUS_TONE[r.status]} />
                          <span className="ds-cell-sub">
                            {r.status === "problem"
                              ? r.problems.join(", ")
                              : r.status === "existing"
                                ? `${nameOf(r.match)}${r.match.customer_type === "one_time" ? " (customer)" : " (member)"}`
                                : r.status === "repeat"
                                  ? `Same as row ${r.repeatOf! + 2}`
                                  : r.warnings.join(", ")}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {shown.length > PREVIEW_LIMIT && <p className="ds-note ci-more">Showing the first {PREVIEW_LIMIT} of {shown.length.toLocaleString("en-US")}.</p>}
              {!shown.length && <p className="ds-note ci-more">No rows here.</p>}
            </div>
            <div className="ds-form-actions ds-sticky-actions">
              <button className="ds-btn ds-btn-primary" disabled={!counts.ready && !(existingMode === "fill" && counts.existing)} onClick={run}>
                {counts.ready ? `Import ${plural(counts.ready, "customer")}` : "Fill in people on file"}
                {existingMode === "fill" && counts.ready > 0 && counts.existing > 0 ? ` and update ${counts.existing}` : ""}
              </button>
              <button className="ds-btn ds-btn-ghost" onClick={() => setStep("map")}>
                Back to columns
              </button>
            </div>
          </div>
        )}

        {step === "running" && (
          <div className="ci-body ci-running">
            <p className="ci-lead">
              Importing {progress.done.toLocaleString("en-US")} of {progress.total.toLocaleString("en-US")}… Keep this screen open.
            </p>
            <div className="ds-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
              <i style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} />
            </div>
          </div>
        )}

        {step === "done" && result && (
          <div className="ci-body">
            <div className="ci-done">
              <Icon name="check" size={22} />
              <div>
                <b>
                  {plural(result.added.length, "customer")} added
                  {result.updated.length ? `, ${plural(result.updated.length, "person", "people")} on file filled in` : ""}.
                </b>
                <p>
                  {[
                    result.skipped.length + counts.repeat ? `${plural(result.skipped.length + counts.repeat, "row")} skipped as already on file or repeated` : "",
                    counts.problem ? `${plural(counts.problem, "row")} needed fixing` : "",
                    result.failed.length ? `${plural(result.failed.length, "row")} couldn't be added` : "",
                  ]
                    .filter(Boolean)
                    .join(". ") || "Every row was imported"}
                  .
                </p>
              </div>
            </div>
            {result.missed.length > 0 && (
              <p className="sales-warn">
                Some details weren&apos;t saved: {result.missed.join(", ")}. Run supabase/migrations/20261231100000_customer_profiles.sql in Supabase, then import the same
                file again with &quot;Fill in what&apos;s missing&quot;.
              </p>
            )}
            {!result.historySaved && (
              <p className="ds-note">Undo for this import is saved on this device only until {IMPORT_SQL} is run in Supabase.</p>
            )}
            {result.failed.length > 0 && (
              <div className="ci-failed">
                <h3 className="sales-section">Couldn&apos;t be added</h3>
                <ul>
                  {result.failed.slice(0, 8).map((f) => (
                    <li key={f.row.index}>
                      Row {f.row.index + 2}, {nameOf(f.row.customer)}: {f.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="ds-form-actions">
              <button className="ds-btn ds-btn-primary" onClick={onClose}>
                See customers
              </button>
              {result.failed.length + counts.problem + counts.repeat > 0 && (
                <button
                  className="ds-btn"
                  onClick={() =>
                    download(
                      `${baseName}-to-fix.csv`,
                      fixRowsCsv([
                        ...result.failed,
                        ...reviewed
                          .filter((r) => r.status === "problem" || r.status === "repeat")
                          .map((r) => ({ row: r, reason: r.status === "repeat" ? `Same person as row ${r.repeatOf! + 2}` : r.problems.join("; ") })),
                      ]),
                    )
                  }
                >
                  Download rows to fix
                </button>
              )}
              <button className="ds-btn ds-btn-ghost" onClick={() => setStep("upload")}>
                Import another file
              </button>
            </div>
            <ImportHistory list={history.list.slice(0, 5)} needsSql={false} undoing={undoing} onUndo={undo} />
          </div>
        )}
      </section>
    </div>
  );
}

function ImportHistory({ list, needsSql, undoing, onUndo }: { list: ImportRecord[]; needsSql: boolean; undoing: string; onUndo: (r: ImportRecord) => void }) {
  if (!list.length) return needsSql ? <p className="ds-note ci-sqlnote">Import history and undo across devices need {IMPORT_SQL} run in Supabase.</p> : null;
  return (
    <div className="ci-history">
      <h3 className="sales-section">Past imports</h3>
      <ul>
        {list.map((r) => (
          <li key={r.id}>
            <div>
              <b>{r.file_name || "Import"}</b>
              <span>
                {new Date(r.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                {r.created_by_name ? ` · ${r.created_by_name}` : ""} · {plural(r.counts?.added ?? r.added_ids.length, "added", "added")}
                {r.counts?.updated ? ` · ${r.counts.updated} filled in` : ""}
                {r.local ? " · saved on this device" : ""}
              </span>
            </div>
            {r.undone_at ? (
              <span className="ds-note">Undone{typeof r.undone_count === "number" ? `, ${plural(r.undone_count, "customer")} removed` : ""}</span>
            ) : r.added_ids.length ? (
              <button className="ds-btn ds-btn-sm" disabled={Boolean(undoing)} onClick={() => onUndo(r)}>
                {undoing === r.id ? "Undoing…" : "Undo"}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
