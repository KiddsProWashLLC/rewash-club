export function buildMemberChangeMessage(input: {
  organizationName: string;
  firstName?: string;
  title: string;
  body?: string;
  portalUrl: string;
}): { sms: string; subject: string; headline: string; greeting: string; body: string };
export const DUPLICATE_WINDOW_MINUTES: number;
export function changeKey(memberId: string, title: string, body: string): string;
