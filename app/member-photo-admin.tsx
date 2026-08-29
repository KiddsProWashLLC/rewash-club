"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import PhotoLightbox from "./photo-lightbox";

const readPhotoWork = (memberId: string) => {
  if (typeof window === "undefined") return {} as any;
  try {
    return JSON.parse(
      sessionStorage.getItem(`rewash:member-photos:${memberId}`) || "{}",
    );
  } catch {
    return {} as any;
  }
};

export default function MemberPhotoAdmin({
  member,
  property,
  visits,
  touchups,
  photos,
  reload,
  showToast,
}: any) {
  const [target, setTarget] = useState(
      () => readPhotoWork(member.id).target || "q1",
    ),
    [stage, setStage] = useState(
      () => readPhotoWork(member.id).stage || "before",
    ),
    [description, setDescription] = useState(
      () => readPhotoWork(member.id).description || "",
    ),
    [uploading, setUploading] = useState(false);
  useEffect(() => {
    sessionStorage.setItem(
      `rewash:member-photos:${member.id}`,
      JSON.stringify({ target, stage, description }),
    );
  }, [member.id, target, stage, description]);
  const visitByQuarter = (q: number) =>
      visits.find((v: any) => v.quarter === q),
    selectedVisit = target.startsWith("q")
      ? visitByQuarter(Number(target.slice(1)))
      : null,
    selectedTouchup = target.startsWith("touch:")
      ? touchups.find((t: any) => t.id === target.slice(6))
      : null;
  const groups = useMemo(
    () =>
      [1, 2, 3, 4]
        .map((q) => ({
          key: `q${q}`,
          title: `Quarter ${q}`,
          copy: visitByQuarter(q)?.title || "Visit not created",
          items: photos.filter(
            (p: any) => p.visit_id === visitByQuarter(q)?.id,
          ),
        }))
        .concat([
          {
            key: "touchups",
            title: "Touch-Ups",
            copy: "Monthly touch-up service photos",
            items: photos.filter((p: any) => p.touchup_id),
          },
        ]),
    [visits, touchups, photos],
  );
  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length || !property) return;
    if (files.some((file) => file.size > 25 * 1024 * 1024))
      return showToast("Each photo must be smaller than 25 MB.");
    if (target.startsWith("q") && !selectedVisit)
      return showToast("Create this quarterly visit before adding photos.");
    if (target.startsWith("touch:") && !selectedTouchup)
      return showToast("Choose a touch-up request first.");
    setUploading(true);
    let uploaded = 0,
      firstError = "";
    for (const [fileIndex, file] of files.entries()) {
      const path = `${member.id}/${selectedVisit?.id || selectedTouchup?.id}/${Date.now()}-${fileIndex}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`,
        { error: storageError } = await db.storage
          .from("care-photos")
          .upload(path, file);
      if (storageError) {
        firstError ||= storageError.message;
        continue;
      }
      const fallback = `${stage === "before" ? "Before" : stage === "after" ? "After" : "Service"} photo · ${selectedVisit?.title || selectedTouchup?.issue_type || "Touch-Up"}`,
        { error } = await db.from("photos").insert({
          member_id: member.id,
          property_id: property.id,
          visit_id: selectedVisit?.id || null,
          touchup_id: selectedTouchup?.id || null,
          storage_path: path,
          caption: description.trim() || fallback,
          category: selectedVisit ? `Q${selectedVisit.quarter}` : "Touch-Up",
          stage,
        });
      if (error) {
        firstError ||= error.message;
        await db.storage.from("care-photos").remove([path]);
      } else uploaded++;
    }
    setUploading(false);
    if (!uploaded)
      return showToast(
        `Photos could not be uploaded${firstError ? `: ${firstError}` : "."}`,
      );
    setDescription("");
    showToast(
      `${uploaded} photo${uploaded === 1 ? "" : "s"} added.${uploaded < files.length ? ` ${files.length - uploaded} could not be added.` : ""}`,
    );
    await reload();
  };
  const remove = async (photo: any) => {
    if (!window.confirm("Remove this photo from the CARE record?")) return;
    await db.storage.from("care-photos").remove([photo.storage_path]);
    const { error } = await db.from("photos").delete().eq("id", photo.id);
    showToast(error ? "Photo could not be removed." : "Photo removed.");
    if (!error) await reload();
  };
  return (
    <article className="workspace-card photo-record-manager">
      <div className="workspace-heading">
        <div>
          <p className="eyebrow">SERVICE PHOTO RECORD</p>
          <h2>Quarterly visits & touch-ups</h2>
          <span>
            Choose the visit, select one or several photos, and they upload
            together.
          </span>
        </div>
      </div>
      <div className="photo-upload-form">
        <label>
          1. Attach to
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            {[1, 2, 3, 4].map((q) => (
              <option key={q} value={`q${q}`}>
                Q{q} · {visitByQuarter(q)?.title || "visit not created"}
              </option>
            ))}
            <optgroup label="Touch-Ups">
              {touchups.length ? (
                touchups.map((t: any) => (
                  <option key={t.id} value={`touch:${t.id}`}>
                    {t.issue_type} ·{" "}
                    {new Date(t.created_at).toLocaleDateString()}
                  </option>
                ))
              ) : (
                <option disabled>No touch-up requests</option>
              )}
            </optgroup>
          </select>
        </label>
        <label>
          2. Photo type
          <select value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="before">Before</option>
            <option value="after">After</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label className="photo-description">
          3. Note (optional)
          <textarea
            rows={2}
            placeholder="Add one note to all selected photos…"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <label
          className={`primary upload-button ${uploading ? "disabled" : ""}`}
        >
          {uploading ? "Uploading photos…" : "4. Choose photos"}
          <input
            type="file"
            accept="image/*,.heic,.heif"
            multiple
            disabled={uploading}
            onChange={upload}
          />
        </label>
      </div>
      {groups.map((group: any) => (
        <section className="photo-record-section" key={group.key}>
          <div>
            <h3>{group.title}</h3>
            <span>
              {group.copy} · {group.items.length} photo
              {group.items.length === 1 ? "" : "s"}
            </span>
          </div>
          <div className="admin-photo-grid">
            {group.items.length ? (
              group.items.map((p: any) => (
                <AdminPhoto key={p.id} photo={p} remove={() => remove(p)} />
              ))
            ) : (
              <p className="photo-empty">No photos attached yet.</p>
            )}
          </div>
        </section>
      ))}
    </article>
  );
}

function AdminPhoto({ photo, remove }: any) {
  const [url, setUrl] = useState(""),
    [downloadUrl, setDownloadUrl] = useState(""),
    [open, setOpen] = useState(false),
    caption = photo.caption || "Service photo",
    meta = `${photo.stage || "other"} · ${new Date(photo.created_at).toLocaleDateString()}`;
  useEffect(() => {
    Promise.all([
      db.storage.from("care-photos").createSignedUrl(photo.storage_path, 3600),
      db.storage
        .from("care-photos")
        .createSignedUrl(photo.storage_path, 3600, { download: true }),
    ]).then(([view, download]) => {
      setUrl(view.data?.signedUrl || "");
      setDownloadUrl(download.data?.signedUrl || "");
    });
  }, [photo.storage_path]);
  return (
    <>
      <figure className="admin-photo-card">
        {url ? (
          <button
            className="photo-open-button"
            onClick={() => setOpen(true)}
            aria-label={`View full photo: ${caption}`}
          >
            <img
              style={{ height: 150, objectFit: "cover" }}
              src={url}
              alt={caption}
            />
          </button>
        ) : (
          <div />
        )}
        <figcaption>
          <span>
            <b>{caption}</b>
            <small>{meta} · Tap to view</small>
          </span>
          <button onClick={remove}>Remove</button>
        </figcaption>
      </figure>
      {open && url && (
        <PhotoLightbox
          url={url}
          downloadUrl={downloadUrl}
          caption={caption}
          meta={meta}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}
