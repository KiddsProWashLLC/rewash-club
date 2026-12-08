export function formatVisitDate(iso: string | null | undefined): string;
export function buildVisitChangeMessage(input: {
  kind: "service_moved" | "visit_rescheduled";
  organizationName: string;
  programName?: string;
  firstName?: string;
  portalUrl: string;
  visitTitle: string;
  visitStart?: string | null;
  previousStart?: string | null;
  serviceName?: string;
  fromVisitTitle?: string;
  reason?: string;
}): {
  sms: string;
  subject: string;
  headline: string;
  body: string;
  detailTitle: string;
  detailWhen: string;
};
