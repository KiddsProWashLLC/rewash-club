"use client";
import { Icon } from "./theme/icons";
import { Card, Empty } from "./theme/ui";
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
          title: visitByQuarter(q)?.title || `Visit ${q}`,
          copy: visitByQuarter(q)?.scheduled_start ? new Date(visitByQuarter(q).scheduled_start).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "Visit not created",
          items: photos.filter(
            (p: any) => p.visit_id === visitByQuarter(q)?.id,
          ),
        }))
        .concat([
          {
            key: "touchups",
            title: "Touch-ups",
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
    <div className="ds-page" style={{ gap: 16 }}>
      <Card title="Add photos" meta="Pick where they belong, then choose one or several photos.">
        <div className="ds-card-body ds-upload-form">
          <label className="ds-field">
            Attach to
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {[1, 2, 3, 4].map((q) => (
                <option key={q} value={`q${q}`}>
                  Visit {q} · {visitByQuarter(q)?.title || "not created yet"}
                </option>
              ))}
              <optgroup label="Touch-ups">
                {touchups.length ? (
                  touchups.map((t: any) => (
                    <option key={t.id} value={`touch:${t.id}`}>
                      {t.issue_type} ·{" "}
                      {new Date(t.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                    </option>
                  ))
                ) : (
                  <option disabled>No touch-up requests</option>
                )}
              </optgroup>
            </select>
          </label>
          <label className="ds-field">
            Photo type
            <select value={stage} onChange={(e) => setStage(e.target.value)}>
              <option value="before">Before</option>
              <option value="after">After</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="ds-field ds-upload-note">
            Note <small>Optional, added to every selected photo</small>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <label className={`ds-btn ds-btn-primary ds-file-btn ${uploading ? "is-disabled" : ""}`}>
            <Icon name="photo" size={16} />
            {uploading ? "Uploading…" : "Choose photos"}
            <input
              type="file"
              accept="image/*,.heic,.heif"
              multiple
              disabled={uploading}
              onChange={upload}
            />
          </label>
        </div>
      </Card>
      {groups.map((group: any) => (
        <Card
          key={group.key}
          title={group.title}
          meta={`${group.copy} · ${group.items.length} photo${group.items.length === 1 ? "" : "s"}`}
        >
          {group.items.length ? (
            <div className="ds-photo-grid">
              {group.items.map((p: any) => (
                <AdminPhoto key={p.id} photo={p} remove={() => remove(p)} />
              ))}
            </div>
          ) : (
            <Empty>No photos yet.</Empty>
          )}
        </Card>
      ))}
    </div>
  );
}

function AdminPhoto({ photo, remove }: any) {
  const [url, setUrl] = useState(""),
    [downloadUrl, setDownloadUrl] = useState(""),
    [open, setOpen] = useState(false),
    caption = photo.caption || "Service photo",
    meta = `${photo.stage || "other"} · ${new Date(photo.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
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
      <figure className="ds-photo">
        {url ? (
          <button
            className="ds-photo-open"
            onClick={() => setOpen(true)}
            aria-label={`View full photo: ${caption}`}
          >
            <img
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
            <small>{meta}</small>
          </span>
          <button className="ds-btn ds-btn-sm ds-btn-ghost" onClick={remove}>
            Remove
          </button>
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
