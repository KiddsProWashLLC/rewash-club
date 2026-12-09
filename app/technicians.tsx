"use client";
// The company's technicians (Settings > Team) and the Technician dropdown used
// wherever a visit or touch-up is assigned. Jobs are assigned by name
// (visits.technician_name, touchup_requests.assigned_staff_name); a
// technician's login sees the jobs whose name matches theirs.
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";

export type Technician = {
  id: string;
  organization_id: string;
  auth_user_id: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
  active: boolean;
  invited_at: string | null;
  last_sign_in_at: string | null;
};

export const TEAM_CHANGED_EVENT = "rewash:team-changed";
export const sameTechName = (a?: string | null, b?: string | null) => {
  const x = String(a || "").trim().toLowerCase();
  return Boolean(x) && x === String(b || "").trim().toLowerCase();
};

// Cached per company so every dropdown on a screen shares one request.
const cache = new Map<string, Promise<Technician[]>>();
export function loadTechnicians(organizationId: string, fresh = false) {
  if (fresh || !cache.has(organizationId))
    cache.set(
      organizationId,
      Promise.resolve(
        db
          .from("technicians")
          .select("*")
          .eq("organization_id", organizationId)
          .order("full_name"),
      ).then(({ data, error }) => (error ? [] : ((data || []) as Technician[]))),
    );
  return cache.get(organizationId)!;
}
export function announceTeamChange(organizationId: string) {
  cache.delete(organizationId);
  window.dispatchEvent(new CustomEvent(TEAM_CHANGED_EVENT));
}

export function useTechnicians(organizationId?: string) {
  const [techs, setTechs] = useState<Technician[]>([]);
  useEffect(() => {
    if (!organizationId) return;
    let live = true;
    const run = () => void loadTechnicians(organizationId).then((rows) => live && setTechs(rows));
    run();
    window.addEventListener(TEAM_CHANGED_EVENT, run);
    return () => {
      live = false;
      window.removeEventListener(TEAM_CHANGED_EVENT, run);
    };
  }, [organizationId]);
  return techs;
}

// A dropdown of the team's active technicians. A name already on the job that
// isn't on the team stays selectable so nothing is lost by opening a form.
export function TechnicianSelect({
  organizationId,
  value,
  onChange,
  id,
  className,
  ariaLabel = "Technician",
  extraNames = [],
}: {
  organizationId?: string;
  value: string | null | undefined;
  onChange: (name: string) => void;
  id?: string;
  className?: string;
  ariaLabel?: string;
  extraNames?: string[];
}) {
  const techs = useTechnicians(organizationId),
    current = String(value || "").trim(),
    active = techs.filter((t) => t.active),
    known = (name: string) => active.some((t) => sameTechName(t.full_name, name)),
    others = [...new Set([current, ...extraNames].map((n) => String(n || "").trim()).filter((n) => n && !known(n)))],
    match = active.find((t) => sameTechName(t.full_name, current));
  return (
    <select
      id={id}
      className={className}
      aria-label={ariaLabel}
      value={match ? match.full_name : current}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Not assigned</option>
      {active.map((t) => (
        <option key={t.id} value={t.full_name}>
          {t.full_name}
        </option>
      ))}
      {others.map((name) => (
        <option key={`other:${name}`} value={name}>
          {name} (not on Team)
        </option>
      ))}
    </select>
  );
}
