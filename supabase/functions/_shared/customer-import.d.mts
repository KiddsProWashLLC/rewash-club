export type ImportCustomer = {
  first_name: string;
  last_name: string;
  email: string;
  email_raw: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  company: string;
  lead_source: string;
  tags: string[];
  notes: string;
  square_feet: number | null;
  gate_code: string;
  billing: { address: string; city: string; state: string; zip: string } | null;
};
export type ReviewedRow = {
  index: number;
  row: string[];
  customer: ImportCustomer;
  problems: string[];
  warnings: string[];
  status: "ready" | "existing" | "repeat" | "problem";
  match?: any;
  repeatOf?: number;
};
export const IMPORT_FIELDS: { key: string; label: string }[];
export function detectDelimiter(text: string): string;
export function parseDelimited(text: string, delimiter?: string): string[][];
export function readTable(text: string): { headers: string[]; rows: string[][] };
export function guessMapping(headers: string[]): string[];
export function cleanState(v: unknown): string;
export function cleanEmail(v: unknown): string;
export function cleanPhone(v: unknown): string;
export function cleanSquareFeet(v: unknown): number | null;
export function cleanZip(v: unknown): string;
export function splitTags(v: unknown): string[];
export function splitName(v: unknown): { first: string; last: string };
export function splitAddress(v: unknown): { line1: string; city: string; state: string; zip: string };
export function rowToCustomer(row: string[], mapping: string[]): ImportCustomer;
export function customerProblems(c: ImportCustomer): string[];
export function customerWarnings(c: ImportCustomer): string[];
export function matchExisting(people: any[], c: any): any;
export function reviewRows(rows: string[][], mapping: string[], people: any[]): ReviewedRow[];
export function fillInChanges(
  person: any,
  profile: any,
  c: ImportCustomer,
): { member: { phone?: string }; profile: { company_name?: string; lead_source?: string; tags?: string[] }; addAddress: boolean; note: string };
export function toCsv(headers: string[], rows: string[][], reasons?: string[]): string;
