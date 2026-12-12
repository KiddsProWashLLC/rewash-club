"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Files on a customer: PDFs, contracts, permits, insurance papers and photos
// that aren't from a visit. Private to the team (bucket customer-files, a
// folder per customer). Up to 25 MB a file.
import { useEffect, useRef, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { Card } from "./theme/ui";
import "./theme/customer-files.css";

const BUCKET = "customer-files",
  MAX_BYTES = 25 * 1024 * 1024;
export const FILES_SQL_HINT = "Files need the database update. Run supabase/migrations/20270113100000_crm_basics.sql in Supabase, then refresh.";
const missing = (msg?: string) => /customer_files|customer-files|bucket not found/i.test(msg || "") && /(does not exist|schema cache|relation|not found)/i.test(msg || "");

export const fileSize = (n?: number | null) => {
  const b = Number(n || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)} MB`;
};
const isImage = (f: any) => /^image\//.test(f.mime_type || "") || /\.(jpe?g|png|gif|webp|heic)$/i.test(f.name || "");
const isPdf = (f: any) => /pdf/.test(f.mime_type || "") || /\.pdf$/i.test(f.name || "");
const safeName = (n: string) => n.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-120) || "file";

async function staffName() {
  const { data } = await db.auth.getUser();
  const u = data?.user;
  return String(u?.user_metadata?.full_name || u?.user_metadata?.name || u?.email || "").trim() || null;
}

function Thumb({ file }: { file: any }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!isImage(file)) return;
    let live = true;
    void db.storage
      .from(BUCKET)
      .createSignedUrl(file.storage_path, 3600, { transform: { width: 96, height: 96, resize: "cover" } })
      .then(({ data }) => live && data?.signedUrl && setUrl(data.signedUrl));
    return () => {
      live = false;
    };
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed thumbnail
  if (url) return <img className="cf-thumb" src={url} alt="" />;
  return (
    <span className={`cf-thumb cf-thumb-icon${isPdf(file) ? " is-pdf" : ""}`}>
      {isPdf(file) ? "PDF" : <Icon name={isImage(file) ? "photo" : "file"} size={20} />}
    </span>
  );
}

export function CustomerFilesCard({ organizationId, memberId, showToast }: { organizationId: string; memberId: string; showToast: (s: string) => void }) {
  const [rows, setRows] = useState<any[] | null>(null),
    [busy, setBusy] = useState(""),
    [needsSql, setNeedsSql] = useState(false),
    [drag, setDrag] = useState(false),
    input = useRef<HTMLInputElement>(null);
  const load = async () => {
    const { data, error } = await db.from("customer_files").select("*").eq("member_id", memberId).order("created_at", { ascending: false });
    if (error) {
      setNeedsSql(missing(error.message));
      if (!missing(error.message)) showToast(`Files could not be loaded: ${error.message}`);
      setRows([]);
      return;
    }
    setRows(data || []);
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load from the database
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);

  const upload = async (list: FileList | File[] | null) => {
    const files = [...(list || [])];
    if (!files.length) return;
    const tooBig = files.filter((f) => f.size > MAX_BYTES);
    if (tooBig.length) showToast(`${tooBig.map((f) => f.name).join(", ")} ${tooBig.length === 1 ? "is" : "are"} over 25 MB and wasn't uploaded.`);
    const ok = files.filter((f) => f.size <= MAX_BYTES);
    if (!ok.length) return;
    const who = await staffName();
    let done = 0;
    for (const f of ok) {
      setBusy(`Uploading ${f.name}…`);
      const path = `${memberId}/${Date.now()}-${safeName(f.name)}`;
      const up = await db.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined, upsert: false });
      if (up.error) {
        setBusy("");
        if (missing(up.error.message)) {
          setNeedsSql(true);
          return showToast(FILES_SQL_HINT);
        }
        return showToast(`${f.name} wasn't uploaded: ${up.error.message}`);
      }
      const { error } = await db.from("customer_files").insert({
        organization_id: organizationId,
        member_id: memberId,
        name: f.name.slice(0, 200),
        storage_path: path,
        size_bytes: f.size,
        mime_type: f.type || null,
        created_by_name: who,
      });
      if (error) {
        await db.storage.from(BUCKET).remove([path]);
        setBusy("");
        return showToast(missing(error.message) ? FILES_SQL_HINT : `${f.name} wasn't saved: ${error.message}`);
      }
      done += 1;
    }
    setBusy("");
    if (input.current) input.current.value = "";
    showToast(done === 1 ? `Uploaded ${ok[0].name}.` : `Uploaded ${done} files.`);
    await load();
  };

  const open = async (f: any, download = false) => {
    const { data, error } = await db.storage.from(BUCKET).createSignedUrl(f.storage_path, 300, download ? { download: f.name } : undefined);
    if (error || !data?.signedUrl) return showToast(`Could not open ${f.name}: ${error?.message || "no link"}`);
    window.open(data.signedUrl, "_blank", "noopener");
  };
  const rename = async (f: any) => {
    const name = window.prompt("File name", f.name)?.trim();
    if (!name || name === f.name) return;
    const { error } = await db.from("customer_files").update({ name: name.slice(0, 200) }).eq("id", f.id);
    if (error) return showToast(`Not renamed: ${error.message}`);
    showToast("File renamed.");
    await load();
  };
  const remove = async (f: any) => {
    if (!window.confirm(`Delete ${f.name}? This can't be undone.`)) return;
    const { error } = await db.from("customer_files").delete().eq("id", f.id);
    if (error) return showToast(`Not deleted: ${error.message}`);
    await db.storage.from(BUCKET).remove([f.storage_path]);
    showToast(`Deleted ${f.name}.`);
    await load();
  };

  return (
    <Card
      title="Files"
      meta={rows?.length ? `${rows.length} file${rows.length === 1 ? "" : "s"} · only your team sees these` : "Only your team sees these"}
      className="cf-card"
      actions={
        !needsSql && (
          <button className="ds-btn ds-btn-sm" disabled={Boolean(busy)} onClick={() => input.current?.click()}>
            <Icon name="plus" size={15} /> Upload
          </button>
        )
      }
    >
      {needsSql ? (
        <p className="ds-note">{FILES_SQL_HINT}</p>
      ) : (
        <>
          <input ref={input} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} />
          <div
            className={`cf-drop${drag ? " is-over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              void upload(e.dataTransfer.files);
            }}
          >
            {rows === null ? (
              <p className="ds-note">Loading files…</p>
            ) : rows.length ? (
              <ul className="cf-list">
                {rows.map((f) => (
                  <li key={f.id} className="cf-row">
                    <button type="button" className="cf-open" onClick={() => void open(f)} title="Open">
                      <Thumb file={f} />
                      <span className="cf-text">
                        <b>{f.name}</b>
                        <small>
                          {[fileSize(f.size_bytes), new Date(f.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), f.created_by_name].filter(Boolean).join(" · ")}
                        </small>
                      </span>
                    </button>
                    <div className="cf-actions">
                      <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" aria-label={`Download ${f.name}`} onClick={() => void open(f, true)}>
                        <Icon name="download" size={16} />
                      </button>
                      <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => void rename(f)}>
                        Rename
                      </button>
                      <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" aria-label={`Delete ${f.name}`} onClick={() => void remove(f)}>
                        <Icon name="close" size={16} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <button type="button" className="cf-empty" onClick={() => input.current?.click()}>
                <Icon name="file" size={22} />
                <span>
                  <b>Drop files here or tap to upload</b>
                  <small>Contracts, permits, insurance papers, PDFs or photos. Up to 25 MB each.</small>
                </span>
              </button>
            )}
            {busy && <p className="cf-busy">{busy}</p>}
          </div>
        </>
      )}
    </Card>
  );
}
