export type FollowupChannel = "both" | "email" | "text";
export type FollowupSettings = {
  estimates_enabled: boolean;
  estimate_days: number[];
  estimate_channel: FollowupChannel;
  invoices_enabled: boolean;
  invoice_days: number[];
  invoice_channel: FollowupChannel;
  send_hour: number;
  time_zone: string;
};
export type FollowupState = {
  active: boolean;
  done: number;
  dueStep: number | null;
  nextOn: string | null;
  reason: null | "off" | "paused" | "answered" | "paid" | "expired" | "finished" | "not_sent" | "no_due_date";
  steps: number;
};
export const DEFAULT_TIME_ZONE: string;
export const LAST_SEND_HOUR: number;
export const MAX_STEPS: number;
export const MAX_DAY: number;
export const DEFAULT_FOLLOWUPS: Readonly<FollowupSettings>;
export function cleanDays(list: unknown): number[];
export function cleanSettings(row: any): FollowupSettings;
export function localParts(at: Date | string, zone?: string): { day: string; hour: number };
export function addDays(isoDate: string, days: number): string;
export function inSendWindow(settings: any, at?: Date): boolean;
export function followupState(kind: "estimate" | "invoice", record: any, settings: any, today: string): FollowupState;
export function followupSummary(kind: "estimate" | "invoice", state: FollowupState, longDay?: (d: string) => string): string;
export function describeDays(days: unknown, after: string): string;
export function followupText(
  kind: "estimate" | "invoice",
  o: { company: string; firstName?: string | null; number: number | string; title?: string; url: string; last?: boolean; validUntil?: string; amount?: string; dueOn?: string },
): string;
