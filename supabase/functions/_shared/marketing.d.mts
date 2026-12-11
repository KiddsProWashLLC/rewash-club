export const SMS_SEGMENT_COST: number;
export const DEFAULT_QUIET: { start: number; end: number };
export const DEFAULT_TIME_ZONE: string;
export const OPT_IN_REPLY_DAYS: number;
export type Pref = {
  sms_consent_status?: string | null;
  marketing_sms_status?: string | null;
  marketing_sms_requested_at?: string | null;
  marketing_email_status?: string | null;
} | null | undefined;
export type Eligibility = { ok: boolean; reason: string };
export function smsSegments(text: string): number;
export function personalize(template: string, values?: { first_name?: string | null; last_name?: string | null; company?: string | null }): string;
export function compliantSms(body: string, company: string): string;
export function findShortener(text: string): string;
export function messageProblems(input: { channel: string; smsBody?: string; emailSubject?: string; emailBody?: string }): string[];
export function localParts(date: Date, timeZone?: string): { hour: number; minute: number };
export function inSendingWindow(date: Date, timeZone?: string, quiet?: { start: number; end: number }): boolean;
export function smsEligibility(pref: Pref, phone?: string | null): Eligibility;
export function emailEligibility(pref: Pref, email?: string | null): Eligibility;
export function optInRequestEligibility(pref: Pref, phone?: string | null): Eligibility;
export function optInRequestText(company: string): string;
export function optInConfirmText(company: string): string;
export function readKeyword(body: string): "stop" | "start" | "yes" | "help" | "";
export function optInStillOpen(pref: Pref, now?: Date): boolean;
export function marketingRoute(
  registration: Record<string, any> | null | undefined,
  settings: Record<string, any> | null | undefined,
): { route: "main" | "marketing" | "none"; serviceSid: string; reason: string };
export function routeLabel(reason: string): string;
export function estimateSend(recipients: number, sampleText: string): { count: number; segments: number; cost: number };
export function nextRun(iso: string, repeat: string, zone?: string): string | null;
export function buildMarketingEmail(input: {
  company: string;
  address?: string | null;
  subject: string;
  body: string;
  unsubscribeUrl: string;
  termsUrl?: string;
  privacyUrl?: string;
  color?: string | null;
  logoUrl?: string | null;
}): { subject: string; html: string; text: string };
export function skipLabel(reason: string): string;
