// Text marketing add-on: what a company pays ReWash Club to send text blasts.
//
// Text blasts cost ReWash Club real money at Twilio (about 1.3 cents a text),
// so they only unlock with this paid add-on. It includes a monthly allowance;
// extra texts come in prepaid packs. Email campaigns stay free.
//
// Pure rules only (no Stripe, no database) so the app, the edge functions and
// the tests share them.

export const TEXT_ADDON = Object.freeze({
  monthlyPrice: 29,
  monthlyTexts: 1000,
  packPrice: 30,
  packTexts: 1000,
  maxPacks: 10,
});

/** Stripe lookup keys carry the amount, so a new price never reuses an old key. */
export const addonLookupKey = (cents = TEXT_ADDON.monthlyPrice * 100) => `rewash_text_marketing_month_${cents}`;
export const packLookupKey = (cents = TEXT_ADDON.packPrice * 100, texts = TEXT_ADDON.packTexts) => `rewash_text_pack_${texts}_${cents}`;

/** Calendar month the monthly allowance belongs to (UTC), e.g. "2026-12". */
export const periodKey = (date = new Date()) => date.toISOString().slice(0, 7);

/** Stripe subscription status -> what we store. */
export function storedAddonStatus(stripeStatus) {
  if (stripeStatus === "active" || stripeStatus === "trialing") return "active";
  if (stripeStatus === "past_due") return "past_due";
  if (stripeStatus === "unpaid" || stripeStatus === "paused") return "unpaid";
  if (stripeStatus === "canceled" || stripeStatus === "incomplete_expired") return "canceled";
  return "none";
}

/** Whether text blasts are unlocked. exempt = the company's CRM is comped (Kidds). */
export function addonAccess(row, exempt = false) {
  if (exempt) return { ok: true, reason: "exempt", unlimited: true };
  const status = row?.status || "none";
  if (status === "comped") return { ok: true, reason: "comped", unlimited: false };
  if (status === "active") return { ok: true, reason: "active", unlimited: false };
  // Stripe keeps retrying a failed card for a while; keep sending meanwhile.
  if (status === "past_due") return { ok: true, reason: "past_due", unlimited: false };
  return { ok: false, reason: status === "unpaid" ? "unpaid" : status === "canceled" ? "canceled" : "none", unlimited: false };
}

/** Texts left right now: what's left of this month's allowance, plus prepaid credits. */
export function textsLeft(row, exempt = false, now = new Date()) {
  const access = addonAccess(row, exempt);
  const allowance = Math.max(0, Number(row?.monthly_allowance ?? TEXT_ADDON.monthlyTexts));
  const samePeriod = row?.period === periodKey(now);
  const used = samePeriod ? Math.max(0, Number(row?.used_this_period || 0)) : 0;
  const sent = samePeriod ? Math.max(0, Number(row?.sent_this_period || 0)) : 0;
  const credits = Math.max(0, Number(row?.credits || 0));
  const included = access.ok && !access.unlimited ? Math.max(0, allowance - used) : 0;
  return {
    unlimited: access.unlimited,
    allowance,
    used,
    sent,
    included_left: included,
    credits,
    left: access.unlimited ? null : access.ok ? included + credits : 0,
  };
}

/** Can a send that needs `needed` texts go out now? */
export function canSendTexts(row, exempt, needed, now = new Date()) {
  const access = addonAccess(row, exempt);
  if (!access.ok) return { ok: false, reason: "addon_needed" };
  const left = textsLeft(row, exempt, now);
  if (left.unlimited) return { ok: true };
  if (needed > left.left) return { ok: false, reason: "out_of_texts", left: left.left, needed };
  return { ok: true };
}

/** Plain-English reason text blasts are locked or paused. */
export function addonLabel(reason, extra = {}) {
  switch (reason) {
    case "addon_needed":
    case "none":
      return `Text blasts need the Text marketing add-on ($${TEXT_ADDON.monthlyPrice}/month, ${TEXT_ADDON.monthlyTexts.toLocaleString("en-US")} texts included). Email campaigns are free.`;
    case "canceled":
      return "Your Text marketing add-on was canceled. Add it again to send text blasts. Email campaigns are free.";
    case "unpaid":
      return "Your Text marketing add-on payment didn't go through. Update your card in Settings > Billing to send text blasts.";
    case "out_of_texts":
      return extra.needed != null
        ? `This needs about ${Number(extra.needed).toLocaleString("en-US")} texts and you have ${Number(extra.left || 0).toLocaleString("en-US")} left. Buy a text pack, or wait for next month's texts.`
        : "Out of texts for this month. Buy a text pack and sending picks up where it stopped.";
    default:
      return "";
  }
}
