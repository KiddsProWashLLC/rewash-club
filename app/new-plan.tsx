"use client";
// New plan: create (or pick) the customer and their property, set the plan
// price, and send the agreement, all from one screen.
import "./agreement-detail.css";
import DrawerBack from "./drawer-back";
import { useEffect, useMemo, useState } from "react";
import { draftKey, readDraft, useFormDraft } from "./form-draft";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { agreementLink, emailAgreement } from "./agreement-actions";
import { billingSummary, cycleMonths, newPlanProblem, type NewPlanInput } from "./plan-helpers";

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);
const PER_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, annual: 1 };

type Props = {
  organizationId: string;
  programName: string;
  members: any[];
  defaults: any;
  visitLabels: string[];
  lastPrice?: { billing_frequency: string; recurring_amount: number; setup_amount: number } | null;
  initialMemberId?: string;
  showToast: (message: string) => void;
  onCreated: (agreementId: string) => Promise<void> | void;
  onCustomize: (memberId: string) => void;
  onClose: () => void;
};

export default function NewPlan({ initialMemberId, organizationId, programName, members, defaults, visitLabels, lastPrice, showToast, onCreated, onCustomize, onClose }: Props) {
  const placeKey = `rewash:last-place:${organizationId}`;
  const planDraftKey = draftKey("new-plan", organizationId);
  // A plan left unsaved for the same customer (or a new one) comes back as it was.
  const [restored] = useState(() => {
    const saved = readDraft<NewPlanInput & { starts_on: string; billing_frequency: string }>(planDraftKey);
    if (!saved) return null;
    if (initialMemberId && saved.value?.member_id !== initialMemberId) return null;
    return saved;
  });
  const [form, setForm] = useState<NewPlanInput & { starts_on: string; billing_frequency: string }>(() => {
    if (restored) return restored.value;
    let place: { city?: string; state?: string } = {};
    try {
      place = JSON.parse(localStorage.getItem(placeKey) || "{}");
    } catch {
      place = {};
    }
    return {
      mode: initialMemberId ? "existing" : "new",
      member_id: initialMemberId || "",
      first_name: "",
      last_name: "",
      email: "",
      phone: "",
      address: "",
      city: place.city || "",
      state: place.state || "",
      zip: "",
      title: `${programName} Plan`,
      starts_on: "",
      billing_frequency: lastPrice?.billing_frequency || "monthly",
      recurring_amount: lastPrice ? String(lastPrice.recurring_amount) : "",
      setup_amount: lastPrice ? String(lastPrice.setup_amount || "") : "",
    };
  });
  const [search, setSearch] = useState(""),
    [busy, setBusy] = useState(""),
    [problem, setProblem] = useState("");
  const draft = useFormDraft(planDraftKey, form, restored ? { __draft: restored } : {});
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  /** Closing on purpose drops the draft; unsaved changes ask first. */
  const close = (fromBackdrop = false) => {
    if (busy) return;
    if (draft.dirty) {
      if (fromBackdrop) return;
      if (!window.confirm("Close this new plan? What you've entered will be lost.")) return;
    }
    draft.discard();
    onClose();
  };
  const set = (changes: Partial<typeof form>) => {
    setProblem("");
    setForm((current) => ({ ...current, ...changes }));
  };
  const existingMatch = useMemo(() => {
    const email = String(form.email || "").trim().toLowerCase();
    return form.mode === "new" && email ? members.find((m) => String(m.email).toLowerCase() === email) : undefined;
  }, [form.mode, form.email, members]);
  const chosen = members.find((m) => m.id === form.member_id);
  const filtered = members
    .filter((m) =>
      `${m.first_name} ${m.last_name} ${m.email} ${m.properties?.[0]?.address_line1 || ""}`.toLowerCase().includes(search.toLowerCase()),
    )
    .slice(0, 200);
  const billing = billingSummary({
    billing_frequency: form.billing_frequency,
    recurring_amount: form.recurring_amount,
    setup_amount: form.setup_amount,
  });

  const submit = async (action: "email" | "link" | "draft") => {
    const issue = existingMatch
      ? `${existingMatch.first_name} ${existingMatch.last_name} already uses that email. Choose them as an existing customer.`
      : newPlanProblem(form);
    if (issue) return setProblem(issue);
    setBusy(action);
    setProblem("");
    let memberId = form.member_id || "",
      email = chosen?.email || String(form.email || "").trim().toLowerCase(),
      propertyId = chosen?.properties?.[0]?.id || "";
    if (form.mode === "new") {
      const { data, error } = await db.rpc("care_admin_create_member", {
        p_email: email,
        p_first_name: String(form.first_name).trim(),
        p_last_name: String(form.last_name).trim(),
        p_phone: String(form.phone || "").trim(),
        p_address: String(form.address).trim(),
        p_city: String(form.city).trim(),
        p_state: String(form.state).trim(),
        p_postal_code: String(form.zip).trim(),
      });
      if (error || !data) {
        setBusy("");
        return setProblem(
          error?.message?.toLowerCase().includes("unique")
            ? "That email already has a profile. Choose them as an existing customer."
            : `The customer could not be created${error?.message ? `: ${error.message}` : "."}`,
        );
      }
      memberId = String(data);
      try {
        localStorage.setItem(placeKey, JSON.stringify({ city: form.city, state: form.state }));
      } catch {
        // remembering the town is only a convenience
      }
      // From here on, a retry must not create the customer a second time.
      setForm((current) => ({ ...current, mode: "existing", member_id: memberId }));
    }
    if (!propertyId) {
      // A customer created a moment ago is not in the loaded list yet.
      const { data: fresh } = await db.from("members").select("email,properties(id)").eq("id", memberId).maybeSingle();
      propertyId = (fresh as any)?.properties?.[0]?.id || "";
      email = (fresh as any)?.email || email;
    }
    if (!propertyId) {
      setBusy("");
      return setProblem("This customer has no property yet. Add their address in Members, then try again.");
    }
    const recurring = Number(form.recurring_amount),
      setup = Number(form.setup_amount || 0);
    const { data: agreement, error: agreementError } = await db
      .from("service_agreements")
      .insert({
        ...defaults,
        member_id: memberId,
        property_id: propertyId,
        title: String(form.title).trim(),
        starts_on: form.starts_on || null,
        expires_on: null,
        visit_months: cycleMonths(form.starts_on),
        billing_frequency: form.billing_frequency,
        recurring_amount: recurring,
        setup_amount: setup,
        annual_recurring_value: recurring * (PER_YEAR[form.billing_frequency] || 12),
        service_schedule: { ...(defaults.service_schedule || {}), _labels: visitLabels },
        internal_notes: defaults.internal_notes || "",
      })
      .select("id,member_id,title,status")
      .single();
    if (agreementError || !agreement) {
      setBusy("");
      return setProblem(
        `${form.mode === "new" ? "The customer was saved, but the" : "The"} agreement could not be created: ${agreementError?.message || "Unknown error"}. Press the button again to retry.`,
      );
    }
    await db.from("service_agreement_events").insert({ agreement_id: agreement.id, event_type: "created", actor_type: "admin" });
    const target = { ...agreement, members: { email } };
    const result =
      action === "email"
        ? await emailAgreement(target, programName)
        : action === "link"
          ? await agreementLink(target)
          : { ok: true, message: "Draft saved. Review it, then send it when you are ready." };
    setBusy("");
    showToast(result.message);
    draft.discard();
    await onCreated(agreement.id);
  };

  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close new plan" onClick={() => close(true)} />
      <aside className="ds-drawer ad-drawer" role="dialog" aria-modal="true" aria-labelledby="new-plan-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close new plan" onClick={() => close()}>
          <DrawerBack close={() => close()} />
        </button>
        <form
          className="ds-drawer-body"
          onSubmit={(e) => {
            e.preventDefault();
            void submit("email");
          }}
        >
          <div className="ds-drawer-head">
            <h2 id="new-plan-title">New plan</h2>
            <p>Add the customer, set the price, and send the agreement in one step.</p>
          </div>

          <div className="ds-seg np-mode" role="group" aria-label="Customer">
            <button type="button" aria-pressed={form.mode === "new"} onClick={() => set({ mode: "new", member_id: "" })}>
              New customer
            </button>
            <button type="button" aria-pressed={form.mode === "existing"} onClick={() => set({ mode: "existing" })}>
              Existing customer
            </button>
          </div>

          {form.mode === "new" ? (
            <div className="ds-form-grid">
              <label className="ds-field">
                First name
                <input required autoComplete="off" value={form.first_name} onChange={(e) => set({ first_name: e.target.value })} />
              </label>
              <label className="ds-field">
                Last name
                <input required autoComplete="off" value={form.last_name} onChange={(e) => set({ last_name: e.target.value })} />
              </label>
              <label className="ds-field">
                Email
                <input required type="email" autoComplete="off" value={form.email} onChange={(e) => set({ email: e.target.value })} />
              </label>
              <label className="ds-field">
                <span>
                  Mobile <small>(optional)</small>
                </span>
                <input type="tel" autoComplete="off" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
              </label>
              {existingMatch && (
                <div className="np-match ds-wide" role="status">
                  {existingMatch.first_name} {existingMatch.last_name} already uses this email.
                  <button type="button" className="ds-btn ds-btn-sm" onClick={() => set({ mode: "existing", member_id: existingMatch.id })}>
                    Use this customer
                  </button>
                </div>
              )}
              <label className="ds-field ds-wide">
                Property address
                <input required autoComplete="off" value={form.address} onChange={(e) => set({ address: e.target.value })} />
              </label>
              <label className="ds-field">
                City
                <input required value={form.city} onChange={(e) => set({ city: e.target.value })} />
              </label>
              <div className="ds-form-grid">
                <label className="ds-field">
                  State
                  <input required value={form.state} onChange={(e) => set({ state: e.target.value })} />
                </label>
                <label className="ds-field">
                  ZIP
                  <input required inputMode="numeric" value={form.zip} onChange={(e) => set({ zip: e.target.value })} />
                </label>
              </div>
            </div>
          ) : (
            <div className="ds-form-grid">
              <label className="ds-field ds-wide">
                Find customer
                <input type="search" placeholder="Name, email or address" value={search} onChange={(e) => setSearch(e.target.value)} />
              </label>
              <label className="ds-field ds-wide">
                Customer
                <select required value={form.member_id} onChange={(e) => set({ member_id: e.target.value })}>
                  <option value="">Choose a customer…</option>
                  {chosen && !filtered.includes(chosen) && (
                    <option value={chosen.id}>
                      {chosen.first_name} {chosen.last_name} · {chosen.email}
                    </option>
                  )}
                  {filtered.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.first_name} {m.last_name} · {m.properties?.[0]?.address_line1 || m.email}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <section className="ad-section">
            <h3 className="ds-section-title">Plan</h3>
            <div className="ds-form-grid">
              <label className="ds-field ds-wide">
                Plan name
                <input required value={form.title} onChange={(e) => set({ title: e.target.value })} />
              </label>
              <label className="ds-field">
                Billing
                <select value={form.billing_frequency} onChange={(e) => set({ billing_frequency: e.target.value })}>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                </select>
              </label>
              <label className="ds-field">
                Price per {billing.periodLabel} ($)
                <input required type="number" min="0" step=".01" value={form.recurring_amount} onChange={(e) => set({ recurring_amount: e.target.value })} />
              </label>
              <label className="ds-field">
                <span>
                  Setup charge ($) <small>(optional)</small>
                </span>
                <input type="number" min="0" step=".01" value={form.setup_amount} onChange={(e) => set({ setup_amount: e.target.value })} />
              </label>
              <label className="ds-field">
                <span>
                  First visit <small>(optional)</small>
                </span>
                <input type="date" value={form.starts_on} onChange={(e) => set({ starts_on: e.target.value })} />
              </label>
            </div>
            <p className="ds-note np-summary">
              {money(billing.recurring)} {billing.cadence.toLowerCase()}
              {billing.setup ? ` plus ${money(billing.setup)} setup` : ""} · {money(billing.annual)} a year. Services, benefits and terms come from your template.
            </p>
          </section>

          {problem && (
            <p className="ds-alert-bad ad-error" role="alert">
              {problem}
            </p>
          )}

          <div className="np-actions ds-sticky-actions">
            {form.mode === "existing" && form.member_id && (
              <button
                type="button"
                className="ds-btn ds-btn-ghost"
                disabled={Boolean(busy)}
                onClick={() => onCustomize(form.member_id || "")}
              >
                Customize services
              </button>
            )}
            <button type="button" className="ds-btn" disabled={Boolean(busy)} onClick={() => submit("draft")}>
              {busy === "draft" ? "Saving…" : "Save draft"}
            </button>
            <button type="button" className="ds-btn" disabled={Boolean(busy)} onClick={() => submit("link")}>
              {busy === "link" ? "Creating…" : "Create and copy link"}
            </button>
            <button className="ds-btn ds-btn-primary" disabled={Boolean(busy)}>
              {busy === "email" ? "Sending…" : "Create and email"}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
