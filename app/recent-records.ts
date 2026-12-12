"use client";
// Recently viewed records (members, customers, leads, estimates, jobs,
// invoices), newest first. Kept on this device, per company. Global search
// shows them before you type.
import type { OpenTarget } from "./admin-links";

export type RecentKind = "member" | "customer" | "lead" | "estimate" | "job" | "invoice";
export type RecentRecord = { kind: RecentKind; id: string; title: string; sub?: string; at: number };

const KEY = "rewash:recent",
  MAX = 12;
let org = "";

/** The admin page tells this module which company is open. */
export function setRecentOrganization(id: string) {
  org = id || "";
}

export function readRecent(): RecentRecord[] {
  if (typeof window === "undefined" || !org) return [];
  try {
    const all = JSON.parse(localStorage.getItem(`${KEY}:${org}`) || "[]");
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

/** Call when a record is opened. Same record again just moves to the top. */
export function rememberRecent(r: Omit<RecentRecord, "at">) {
  if (typeof window === "undefined" || !org || !r.id || !r.title?.trim()) return;
  const next = [{ ...r, title: r.title.trim(), at: Date.now() }, ...readRecent().filter((x) => !(x.kind === r.kind && x.id === r.id))].slice(0, MAX);
  try {
    localStorage.setItem(`${KEY}:${org}`, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}

export function forgetRecent(kind: RecentKind, id: string) {
  if (typeof window === "undefined" || !org) return;
  try {
    localStorage.setItem(`${KEY}:${org}`, JSON.stringify(readRecent().filter((x) => !(x.kind === kind && x.id === id))));
  } catch {
    /* ignore */
  }
}

/** Where a record opens. */
export function recentTarget(kind: RecentKind, id: string): OpenTarget {
  switch (kind) {
    case "member":
      return { section: "Members", memberId: id };
    case "customer":
      return { section: "Customers", memberId: id };
    case "lead":
      return { section: "Leads", recordId: id };
    case "estimate":
      return { section: "Estimates", recordId: id };
    case "job":
      return { section: "Jobs", recordId: id };
    case "invoice":
      return { section: "Invoices", recordId: id };
  }
}

export const KIND_LABEL: Record<RecentKind, string> = {
  member: "Member",
  customer: "Customer",
  lead: "Lead",
  estimate: "Estimate",
  job: "Job",
  invoice: "Invoice",
};

export const KIND_ICON: Record<RecentKind, string> = {
  member: "user",
  customer: "user",
  lead: "funnel",
  estimate: "clipboard",
  job: "briefcase",
  invoice: "receipt",
};
