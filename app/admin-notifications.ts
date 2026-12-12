// Admin notification events. Keep in sync with
// supabase/functions/notify-admins, the 20261208190000 and 20261214100000
// (technician) migrations and
// supabase/functions/_shared/stripe.ts (payment events) and
// supabase/functions/_shared/sales.ts (estimates and invoices).
export const ADMIN_EVENTS: { key: string; label: string; hint: string }[] = [
  { key: "agreement_accepted", label: "Agreement accepted", hint: "A member signs their agreement." },
  { key: "agreement_declined", label: "Agreement declined", hint: "A member declines their agreement." },
  { key: "agreement_viewed", label: "Agreement opened", hint: "A member opens the agreement link." },
  { key: "agreement_unsigned", label: "Agreement not signed after 3 days", hint: "Daily check, once per agreement." },
  { key: "agreement_expired", label: "Agreement link expired", hint: "Daily check, once per agreement." },
  { key: "member_message", label: "Portal message", hint: "A member sends a message in the portal." },
  { key: "sms_received", label: "Text from a customer", hint: "A text arrives on the company number." },
  { key: "touchup_requested", label: "Touch-up request", hint: "A member asks for a touch-up." },
  { key: "member_plan_request", label: "Visit or plan request", hint: "A member asks to change a visit date, skip a visit, pause or cancel." },
  { key: "referral_submitted", label: "New referral", hint: "Someone uses a member's referral link." },
  { key: "plan_change_response", label: "Plan change answered", hint: "A member approves or declines a plan change." },
  { key: "visit_overdue", label: "Visit overdue", hint: "Daily check: a visit's time passed and it isn't done." },
  { key: "reminder_failed", label: "Visit reminder failed", hint: "A reminder email or text couldn't be sent." },
  { key: "tech_job_completed", label: "Technician finished a job", hint: "A technician marks a visit or touch-up complete." },
  { key: "tech_problem", label: "Technician flagged a problem", hint: "A technician reports a problem on a job." },
  { key: "tech_reschedule_request", label: "Technician can't make a job", hint: "A technician asks to move a job. Approve it in Schedule." },
  { key: "lead_received", label: "New quote request", hint: "Someone fills in your online quote request form." },
  { key: "review_received", label: "New Google review", hint: "A new review shows up on your Google Business Profile (once connected)." },
  { key: "review_feedback", label: "Private feedback", hint: "A customer sends private feedback from their review link." },
  { key: "estimate_viewed", label: "Estimate opened", hint: "A customer opens an estimate link." },
  { key: "estimate_approved", label: "Estimate approved", hint: "A customer picks an option and signs an estimate." },
  { key: "estimate_declined", label: "Estimate declined", hint: "A customer declines an estimate." },
  { key: "invoice_ready", label: "Invoice ready to send", hint: "A one-time job is done and its invoice draft is waiting." },
  { key: "payment_setup", label: "Card added", hint: "A customer adds a card and their billing starts." },
  { key: "payment_received", label: "Payment received", hint: "A customer's card is charged, or an invoice is paid." },
  { key: "payment_failed", label: "Payment failed", hint: "A charge is declined. Stripe retries the card." },
  { key: "payment_refunded", label: "Payment refunded", hint: "A charge is refunded in Stripe." },
  { key: "billing_canceled", label: "Billing stopped", hint: "A plan's Stripe billing is canceled." },
  { key: "crm_trial_ending", label: "ReWash Club trial ending", hint: "Your ReWash Club free trial ends in 3 days." },
  { key: "crm_payment_failed", label: "ReWash Club payment failed", hint: "Your ReWash Club subscription payment didn't go through." },
];

// Owners and admins get every alert by email and text until they change it.
export const defaultOn = (role: string) => role === "owner" || role === "admin";
