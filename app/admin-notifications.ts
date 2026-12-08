// Admin notification events. Keep in sync with
// supabase/functions/notify-admins and the 20261208190000 migration.
export const ADMIN_EVENTS: { key: string; label: string; hint: string }[] = [
  { key: "agreement_accepted", label: "Agreement accepted", hint: "A member signs their agreement." },
  { key: "agreement_declined", label: "Agreement declined", hint: "A member declines their agreement." },
  { key: "agreement_viewed", label: "Agreement opened", hint: "A member opens the agreement link." },
  { key: "agreement_unsigned", label: "Agreement not signed after 3 days", hint: "Daily check, once per agreement." },
  { key: "agreement_expired", label: "Agreement link expired", hint: "Daily check, once per agreement." },
  { key: "member_message", label: "Portal message", hint: "A member sends a message in the portal." },
  { key: "sms_received", label: "Text from a customer", hint: "A text arrives on the company number." },
  { key: "touchup_requested", label: "Touch-up request", hint: "A member asks for a touch-up." },
  { key: "referral_submitted", label: "New referral", hint: "Someone uses a member's referral link." },
  { key: "plan_change_response", label: "Plan change answered", hint: "A member approves or declines a plan change." },
  { key: "visit_overdue", label: "Visit overdue", hint: "Daily check: a visit's time passed and it isn't done." },
  { key: "reminder_failed", label: "Visit reminder failed", hint: "A reminder email or text couldn't be sent." },
];

// Owners and admins get every alert by email and text until they change it.
export const defaultOn = (role: string) => role === "owner" || role === "admin";
