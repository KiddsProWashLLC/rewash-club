export type CustomerEventKey =
  | "visit_changes"
  | "visit_progress"
  | "service_changes"
  | "report_ready"
  | "touchup_updates"
  | "plan_changes";
export const CUSTOMER_EVENTS: { key: CustomerEventKey; label: string; hint: string }[];
export const REMINDER_DAY_OPTIONS: number[];
export const DEFAULT_REMINDER_DAYS: number[];
export const DEFAULT_REMINDER_HOUR: number;
export function reminderDayLabel(days: number): string;
export function hourLabel(hour: number, zone?: string): string;
export type CustomerSettings = {
  channels: Record<string, { sms: boolean; email: boolean }>;
  reminderDays: number[];
  reminderSms: boolean;
  reminderEmail: boolean;
  reminderHour: number;
};
export function customerSettings(row: unknown): CustomerSettings;
export function easternHour(now?: Date): number;
