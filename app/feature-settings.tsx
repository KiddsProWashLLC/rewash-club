"use client";
import "./feature-settings.css";
import { useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import {
  NAV_ITEMS,
  kindOn,
  sellsLabel,
  type BusinessFeatures,
} from "./business-features";

const CHOICES: { key: string; title: string; text: string; plans: boolean; oneTime: boolean }[] = [
  { key: "both", title: "Both", text: "Service plans and one-time jobs.", plans: true, oneTime: true },
  { key: "plans", title: "Service plans", text: "Members on a yearly plan with scheduled visits.", plans: true, oneTime: false },
  { key: "one", title: "One-time jobs", text: "Estimates, jobs and invoices for single cleanings.", plans: false, oneTime: true },
];

const GROUP_TEXT: Record<string, string> = {
  Workspace: "Everyday screens",
  "Service plans": "Service plans",
  "One-time jobs": "One-time jobs",
};

// Settings > What you sell: plans, one-time jobs or both, and which screens
// show in the menu. Saved on the company, so every admin sees the same menu.
export default function FeatureSettings({
  organizationId,
  features,
  onChange,
  showToast,
}: {
  organizationId: string;
  features: BusinessFeatures;
  onChange: (features: BusinessFeatures) => void;
  showToast: (message: string) => void;
}) {
  const [form, setForm] = useState<BusinessFeatures>(features),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const dirty =
    form.plans !== features.plans ||
    form.oneTime !== features.oneTime ||
    [...form.hidden].sort().join() !== [...features.hidden].sort().join();
  const choice = CHOICES.find((c) => c.plans === form.plans && c.oneTime === form.oneTime)?.key || "both";
  const toggleScreen = (route: string, show: boolean) =>
    setForm((current) => ({
      ...current,
      hidden: show ? current.hidden.filter((r) => r !== route) : [...current.hidden, route],
    }));
  const save = async () => {
    setSaving(true);
    setError("");
    const { error: saveError } = await db
      .from("organizations")
      .update({
        offers_plans: form.plans,
        offers_one_time: form.oneTime,
        hidden_screens: form.hidden,
        updated_at: new Date().toISOString(),
      })
      .eq("id", organizationId);
    setSaving(false);
    if (saveError) {
      setError(
        /offers_plans|hidden_screens|offers_one_time|column/i.test(saveError.message)
          ? "This setting needs a quick database update first. Run the SQL file 20261221100000_business_features.sql in Supabase, then save again."
          : `Could not save: ${saveError.message}`,
      );
      return;
    }
    onChange(form);
    showToast(`Saved. Your menu now shows ${sellsLabel(form).toLowerCase()}.`);
  };
  const groups = ["Workspace", "Service plans", "One-time jobs"];
  return (
    <div className="ds-stack feature-settings">
      {error && <div className="ds-alert-bad">{error}</div>}
      <section className="ds-card">
        <div className="ds-card-head">
          <h2>What does your company sell?</h2>
          <div className="ds-card-actions">
            <button className="ds-btn ds-btn-primary" disabled={saving || !dirty} onClick={() => void save()}>
              {saving ? "Saving…" : dirty ? "Save changes" : "Saved"}
            </button>
          </div>
        </div>
        <div className="ds-card-body">
          <p className="ds-note">The menu, home screen and setup steps only show what you use. You can change this any time; nothing is deleted.</p>
          <div className="feature-choices" role="radiogroup" aria-label="What your company sells">
            {CHOICES.map((c) => (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={choice === c.key}
                className={`feature-choice${choice === c.key ? " active" : ""}`}
                onClick={() => setForm((current) => ({ ...current, plans: c.plans, oneTime: c.oneTime }))}
              >
                <span className="feature-choice-dot">{choice === c.key && <Icon name="check" size={14} />}</span>
                <b>{c.title}</b>
                <small>{c.text}</small>
              </button>
            ))}
          </div>
        </div>
      </section>
      <section className="ds-card">
        <div className="ds-card-head">
          <h2>Menu</h2>
          <div className="ds-card-actions">
            <button className="ds-btn ds-btn-primary" disabled={saving || !dirty} onClick={() => void save()}>
              {saving ? "Saving…" : dirty ? "Save changes" : "Saved"}
            </button>
          </div>
        </div>
        <div className="ds-card-body ds-stack">
          <p className="ds-note">Uncheck any screen your team doesn&apos;t use to hide it from the menu.</p>
          {groups.map((group) => {
            const items = NAV_ITEMS.filter((item) => item.group === group && !item.fixed && kindOn(item.kind, form));
            if (!items.length) return null;
            return (
              <div key={group} className="feature-group">
                <div className="nav-label">{GROUP_TEXT[group]}</div>
                {items.map((item) => (
                  <label className="ds-check feature-screen" key={item.route} aria-label={`Show ${item.label}`}>
                    <input
                      type="checkbox"
                      checked={!form.hidden.includes(item.route)}
                      onChange={(e) => toggleScreen(item.route, e.target.checked)}
                    />
                    <span>
                      <b>{item.label}</b>
                      <small>{item.help}</small>
                    </span>
                  </label>
                ))}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
