import type { SupabaseClient } from "@supabase/supabase-js";
import { alertMember } from "./member-alert";

type ReportVisit = {
  id: string;
  member_id: string;
  title: string;
  status: string;
  scheduled_start?: string | null;
  report_published_at?: string | null;
  visit_services?: { service_name: string; completed: boolean }[];
};

// Services that were not checked off. A report may still be published with
// these: the member sees them marked "Not completed on this visit".
export const unfinishedServices = (visit: ReportVisit) =>
  (visit.visit_services || []).filter((service) => !service.completed);

// Publishes a completed visit's report (notes, recommendations, photos) to the
// member and notifies them in the portal. Returns an error message or "".
export async function publishVisitReport(
  db: SupabaseClient,
  visit: ReportVisit,
  programName: string,
): Promise<{ error: string; noticeFailed?: boolean; delivery?: string }> {
  if (visit.status !== "completed")
    return { error: "Complete the visit before publishing its report." };
  if (!visit.scheduled_start)
    return { error: "Add the completed visit date before publishing." };
  const now = new Date().toISOString();
  const { error } = await db
    .from("visits")
    .update({ report_published_at: now, updated_at: now })
    .eq("id", visit.id);
  if (error) return { error: "Report could not be published." };
  const unfinished = unfinishedServices(visit).length;
  const delivery = await alertMember({
    event: "report_ready",
    memberId: visit.member_id,
    change: {
      title: visit.report_published_at
        ? `Your ${programName} service report was updated`
        : `Your ${programName} service report is ready`,
      body: unfinished
        ? `View the checklist, technician notes, recommendations, and photos for ${visit.title}. ${unfinished} service${unfinished === 1 ? " was" : "s were"} not completed on this visit.`
        : `View the completed checklist, technician notes, recommendations, and photos for ${visit.title}.`,
    },
    portal: { kind: "visit_report", target_type: "visit", target_id: visit.id },
  });
  return { error: "", delivery };
}
