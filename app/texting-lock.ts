// Why texting can't be set up yet (free trial, unpaid, no plan), worded for
// the screens that send texts. The server enforces the same rule in
// messaging-admin; this only explains it where people run into it.
export type TextingLock = { reason: "trial" | "payment_failed" | "no_plan" | string; message: string } | null;

export const textingLockTitle = (lock: NonNullable<TextingLock>) =>
  lock.reason === "trial"
    ? "Texting opens when your free trial ends"
    : lock.reason === "payment_failed"
      ? "Texting setup is paused"
      : "Texting needs a paid plan";

export const textingLockButton = (lock: NonNullable<TextingLock>) =>
  lock.reason === "trial" ? "Start my plan" : lock.reason === "payment_failed" ? "Update card" : "Choose a plan";

/** One sentence on why, plus what still works. */
export const textingLockText = (lock: NonNullable<TextingLock>) =>
  lock.reason === "trial"
    ? "A business number and carrier registration cost real fees, so they open when your paid plan starts. Start your plan today in Billing to text sooner. Email works the whole time."
    : lock.message;
