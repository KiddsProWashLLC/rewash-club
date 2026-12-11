export type TwilioAccountRow = {
  account_sid?: string | null;
  uses_main_account?: boolean;
  texting_paused?: boolean;
  closed_at?: string | null;
} | null;
export type TwilioAccountPick = {
  mode: "main" | "subaccount" | "unassigned" | "closed";
  accountSid: string;
  paused: boolean;
};
export function pickTwilioAccount(row: TwilioAccountRow, mainSid: string): TwilioAccountPick;
export function needsLegacyMainAccount(existing: {
  numbers: Array<{ status?: string }>;
  registration?: null | {
    provider_brand_sid?: string | null;
    provider_campaign_sid?: string | null;
    provider_customer_profile_sid?: string | null;
  };
}): boolean;
export function webhookAccountKind(accountSid: string | null | undefined, mainSid: string): "main" | "subaccount" | "unknown";
export function subaccountName(companyName: string, organizationId: string): string;
export function textingAccountLabel(
  row: TwilioAccountRow,
  twilioStatus?: string | null,
): { state: "closed" | "none" | "twilio_suspended" | "paused" | "main" | "subaccount"; label: string };
