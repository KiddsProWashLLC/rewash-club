// Customer import from a spreadsheet (CSV, TSV or rows pasted from Excel or
// Google Sheets). Pure helpers shared by the import screen and its tests:
// read the file, guess which column is which, turn rows into customers, and
// sort them into ready / already on file / repeated / needs fixing.

/* ------------------------------------------------------------------ */
/* Reading the file                                                    */
/* ------------------------------------------------------------------ */

/** The separator the header row uses: tab, comma or semicolon. */
export function detectDelimiter(text) {
  const first = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/).find((l) => l.trim()) || "";
  const count = (ch) => {
    let n = 0,
      quoted = false;
    for (const c of first) {
      if (c === '"') quoted = !quoted;
      else if (c === ch && !quoted) n++;
    }
    return n;
  };
  const tabs = count("\t"),
    commas = count(","),
    semis = count(";");
  if (tabs && tabs >= commas) return "\t";
  if (semis > commas) return ";";
  return ",";
}

/** Rows of cells from CSV text (quotes, "" escapes and line breaks inside quotes). */
export function parseDelimited(text, delimiter = detectDelimiter(text)) {
  const src = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((v) => v.trim())).filter((r) => r.some((v) => v !== ""));
}

/** { headers, rows } with every row padded to the header width. */
export function readTable(text) {
  const all = parseDelimited(text);
  if (!all.length) return { headers: [], rows: [] };
  const width = Math.max(...all.map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => all[0][i] || `Column ${i + 1}`);
  const rows = all.slice(1).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
  return { headers, rows };
}

/* ------------------------------------------------------------------ */
/* Columns                                                             */
/* ------------------------------------------------------------------ */

/** What a column can be. Order is the order shown in the picker. */
export const IMPORT_FIELDS = [
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name" },
  { key: "full_name", label: "Full name" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Mobile phone" },
  { key: "alt_phone", label: "Other phone (used if no mobile)" },
  { key: "address", label: "Street address" },
  { key: "address2", label: "Apt / unit" },
  { key: "city", label: "City" },
  { key: "state", label: "State" },
  { key: "zip", label: "ZIP" },
  { key: "full_address", label: "Whole address in one cell" },
  { key: "company", label: "Company" },
  { key: "lead_source", label: "Lead source" },
  { key: "tags", label: "Tags" },
  { key: "notes", label: "Notes" },
  { key: "square_feet", label: "Home size (sq ft)" },
  { key: "gate_code", label: "Gate code" },
  { key: "billing_address", label: "Billing street" },
  { key: "billing_city", label: "Billing city" },
  { key: "billing_state", label: "Billing state" },
  { key: "billing_zip", label: "Billing ZIP" },
];

const key = (h) => String(h || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Header words used by Jobber, Housecall Pro, Square, QuickBooks, Excel
// templates and people typing their own. Checked in order; first match wins.
const RULES = [
  ["email", /^(e ?mails?|email address(es)?|primary email|customer email|client email|emails?)$/],
  ["email", /\be ?mails?\b/],
  ["first_name", /^(first|first name|fname|given name|client first name|customer first name|contact first name)$/],
  ["last_name", /^(last|last name|lname|surname|family name|client last name|customer last name|contact last name)$/],
  ["full_name", /^(name|full name|display name|client name|customer name|customer|client|contact name|contact)$/],
  ["company", /^(company|company name|business|business name|organization)$/],
  ["phone", /\b(mobile|cell)\b/],
  ["alt_phone", /\b(home|work|main|other|landline|office)\b.*\b(phone|number|ph)\b|\bphone\b.*\b(home|work|main|other)\b/],
  ["phone", /^(phone|phones|phone number|phone numbers|telephone|tel|phone #|phone s|primary phone|main phone s?)$/],
  ["phone", /\bphone\b/],
  ["billing_address", /\bbilling\b.*\b(street|address|line ?1)\b(?!.*\b2\b)/],
  ["billing_city", /\bbilling\b.*\bcity\b/],
  ["billing_state", /\bbilling\b.*\b(state|province)\b/],
  ["billing_zip", /\bbilling\b.*\b(zip|postal)\b/],
  ["address2", /\b(street ?2|address ?2|address line ?2|line ?2|apt|unit|suite)\b/],
  ["full_address", /^(full address|service address full|complete address)$/],
  ["address", /\b(street ?1?|address ?1?|address line ?1|street address|service address|property address|line ?1)\b/],
  ["city", /\b(city|town)\b/],
  ["state", /\b(state|province|region)\b/],
  ["zip", /\b(zip|zipcode|zip code|postal|postcode|postal code)\b/],
  ["lead_source", /\b(lead source|source|referral source|referred by|how did you hear)\b/],
  ["tags", /^(tags?|labels?|customer tags|client tags)$/],
  ["notes", /^(notes?|customer notes|client notes|comments?|description|private notes)$/],
  ["square_feet", /\b(sq ?ft|square ?feet|square ?footage|home size|house size)\b/],
  ["gate_code", /\b(gate|gate code|access code|lockbox)\b/],
];

/**
 * A field key (or "" to skip) for each header. Service addresses win over
 * billing ones; when a file only has a billing address it becomes the service
 * address. Each field is used once, by its first column.
 */
export function guessMapping(headers) {
  const used = new Set();
  const out = (headers || []).map(() => "");
  const k = (headers || []).map(key);
  // Columns that clearly say "service" or "property" claim the address fields first.
  const serviceFirst = k.map((h, i) => [h, i]).sort((a, b) => Number(/\b(service|property)\b/.test(b[0])) - Number(/\b(service|property)\b/.test(a[0])));
  for (const [h, i] of serviceFirst) {
    if (!h || /\b(id|created|updated|date|balance|status|archived|count|total)\b/.test(h)) continue;
    const isBilling = /\bbilling\b/.test(h);
    for (const [field, re] of RULES) {
      if (!re.test(h)) continue;
      if (isBilling && !field.startsWith("billing_")) continue;
      if (used.has(field)) break;
      out[i] = field;
      used.add(field);
      break;
    }
  }
  if (!used.has("address") && !used.has("full_address") && used.has("billing_address")) {
    out.forEach((f, i) => {
      if (f.startsWith("billing_")) out[i] = f === "billing_address" ? "address" : f.replace("billing_", "");
    });
  }
  // A "name" column next to first/last columns is usually a display name: skip it.
  if (used.has("first_name") && used.has("last_name")) out.forEach((f, i) => f === "full_name" && (out[i] = ""));
  return out;
}

/* ------------------------------------------------------------------ */
/* Cells                                                               */
/* ------------------------------------------------------------------ */

const STATES = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT",
  delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL",
  indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT",
  nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA",
  "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT",
  vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
};

const STATE_CODES = new Set(Object.values(STATES));

/** Two-letter state code when the cell is a US state name; otherwise the cell as typed. */
export function cleanState(v) {
  const s = String(v || "").trim();
  if (/^[a-z]{2}$/i.test(s)) return s.toUpperCase();
  return STATES[s.toLowerCase().replace(/\./g, "")] || s;
}

/** First email address in the cell, lower case ("" when there isn't one). */
export function cleanEmail(v) {
  const m = String(v || "").match(/[^\s,;<>"'()]+@[^\s,;<>"'()]+\.[a-z]{2,}/i);
  return m ? m[0].toLowerCase().replace(/^mailto:/, "") : "";
}

/** First US phone number in the cell as (555) 123-4567 ("" when there isn't one). */
export function cleanPhone(v) {
  const text = String(v || "");
  // Several numbers can share a cell ("Main: 555-...; Cell: 555-...").
  for (const part of text.split(/[,;/|\n]|\bor\b/)) {
    let d = part.replace(/(ext|x)\.?\s*\d+$/i, "").replace(/\D/g, "");
    if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
    if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  }
  return "";
}

/** Whole number of square feet, or null. Accepts "2,350", "2350 sq ft", "2.3k". */
export function cleanSquareFeet(v) {
  const s = String(v || "").toLowerCase().replace(/,/g, "").trim();
  const m = s.match(/(\d+(?:\.\d+)?)\s*(k)?/);
  if (!m) return null;
  const n = Math.round(Number(m[1]) * (m[2] ? 1000 : 1));
  return n >= 100 && n <= 100000 ? n : null;
}

/** Five-digit ZIP; puts back a leading 0 that Excel dropped ("2134" -> "02134"). */
export function cleanZip(v) {
  const s = String(v || "").trim();
  if (/^\d{4}$/.test(s)) return `0${s}`;
  return (s.match(/\d{5}/) || [s])[0];
}

/** Tags split on commas, semicolons or pipes; trimmed, no repeats. */
export function splitTags(v) {
  const seen = new Set();
  return String(v || "")
    .split(/[,;|]/)
    .map((t) => t.trim().replace(/\s+/g, " ").slice(0, 40))
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
}

/** "Smith, John" or "John Q Smith" -> { first, last }. */
export function splitName(v) {
  const s = String(v || "").replace(/\s+/g, " ").trim();
  if (!s) return { first: "", last: "" };
  if (s.includes(",")) {
    const [last, first] = s.split(",").map((x) => x.trim());
    if (first && last) return { first, last };
  }
  // "John & Mary Smith" keeps "John & Mary" together.
  const parts = s.split(" ");
  if (parts.length === 1) return { first: parts[0], last: "" };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

/** "123 Main St, Apt 2, Springfield, IL 62701" -> { line1, city, state, zip }. */
export function splitAddress(v) {
  const s = String(v || "").replace(/\s+/g, " ").replace(/,?\s*(USA|United States( of America)?)$/i, "").trim();
  if (!s) return { line1: "", city: "", state: "", zip: "" };
  const parts = s.split(",").map((p) => p.trim()).filter(Boolean);
  let zip = "",
    state = "";
  let last = parts[parts.length - 1] || "";
  const zipMatch = last.match(/\b(\d{5})(?:-\d{4})?$/);
  if (zipMatch) {
    zip = zipMatch[1];
    last = last.slice(0, zipMatch.index).trim();
  }
  const stateMatch = last.match(/(?:^|\s)([A-Za-z]{2}|[A-Za-z]+(?: [A-Za-z]+)?)$/);
  if (parts.length >= 3 && stateMatch && cleanState(stateMatch[1]).length === 2) {
    state = cleanState(stateMatch[1]);
    last = last.slice(0, stateMatch.index).trim();
  } else if (zip && parts.length === 2) {
    // "Street, City ST ZIP": the state is the last word (or two words, like
    // "New York"), when it is a real state and a city is left before it.
    const words = last.split(" ");
    for (const take of [2, 1]) {
      if (words.length <= take) continue;
      const code = cleanState(words.slice(-take).join(" "));
      if (STATE_CODES.has(code)) {
        state = code;
        last = words.slice(0, -take).join(" ");
        break;
      }
    }
  }
  const rest = [...parts.slice(0, -1), last].filter(Boolean);
  if (rest.length === 1) return { line1: rest[0], city: "", state, zip };
  const city = rest.pop();
  return { line1: rest.join(", "), city, state, zip };
}

/* ------------------------------------------------------------------ */
/* Rows -> customers                                                   */
/* ------------------------------------------------------------------ */

/** One customer from a row, using mapping[i] = field key for column i. */
export function rowToCustomer(row, mapping) {
  const get = (f) =>
    mapping
      .map((m, i) => (m === f ? String(row[i] ?? "").trim() : ""))
      .filter(Boolean)
      .join(" ");
  let first = get("first_name"),
    last = get("last_name");
  const company = get("company");
  if (!first && !last) ({ first, last } = splitName(get("full_name")));
  else if (!last && first.includes(" ") && !get("full_name")) ({ first, last } = splitName(first));
  if (!first && !last && company) ({ first, last } = splitName(company));
  let address = get("address"),
    city = get("city"),
    state = cleanState(get("state")),
    zip = cleanZip(get("zip"));
  const whole = get("full_address");
  if (whole) {
    const a = splitAddress(whole);
    address = address || a.line1;
    city = city || a.city;
    state = state || a.state;
    zip = zip || a.zip;
  }
  const unit = get("address2");
  if (unit && address && !address.toLowerCase().includes(unit.toLowerCase())) address = /^\d/.test(unit) ? `${address} #${unit}` : `${address}, ${unit}`;
  const billing = {
    address: get("billing_address"),
    city: get("billing_city"),
    state: cleanState(get("billing_state")),
    zip: cleanZip(get("billing_zip")),
  };
  const differentBilling = Boolean(billing.address) && billing.address.toLowerCase() !== address.toLowerCase();
  return {
    first_name: first,
    last_name: last,
    email: cleanEmail(get("email")),
    email_raw: get("email"),
    phone: cleanPhone(get("phone")) || cleanPhone(get("alt_phone")),
    address,
    city,
    state,
    zip,
    company,
    lead_source: get("lead_source"),
    tags: splitTags(mapping.map((m, i) => (m === "tags" ? row[i] : "")).filter(Boolean).join(",")),
    notes: mapping
      .map((m, i) => (m === "notes" ? String(row[i] ?? "").trim() : ""))
      .filter(Boolean)
      .join("\n"),
    square_feet: cleanSquareFeet(get("square_feet")),
    gate_code: get("gate_code"),
    billing: differentBilling ? billing : null,
  };
}

/** Reasons a customer can't be added as is ([] = fine). */
export function customerProblems(c) {
  const out = [];
  if (!c.first_name && !c.last_name) out.push("No name");
  if (!c.email) out.push(c.email_raw ? `Email "${c.email_raw}" doesn't look right` : "No email");
  if (!c.address) out.push("No street address");
  return out;
}

/** Smaller things worth a look that don't stop the import. */
export function customerWarnings(c) {
  const out = [];
  if (!c.city) out.push("No city");
  if (!c.phone) out.push("No mobile phone");
  if (!c.last_name) out.push("No last name");
  return out;
}

const digits = (v) => String(v ?? "").replace(/\D/g, "").slice(-10);
const norm = (v) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Someone on file who looks like this customer: same email, same 10-digit
 * phone, or same name at the same street. Same rules as adding by hand.
 */
export function matchExisting(people, c) {
  const email = norm(c.email),
    phone = digits(c.phone),
    name = norm(`${c.first_name || ""} ${c.last_name || ""}`),
    street = norm(c.address);
  return (
    people.find((m) => email && norm(m.email) === email) ||
    people.find((m) => phone.length === 10 && digits(m.phone) === phone) ||
    people.find(
      (m) =>
        name &&
        street &&
        norm(`${m.first_name || ""} ${m.last_name || ""}`) === name &&
        ((m.properties || []).some((h) => norm(h.address_line1) === street) || norm(m.address) === street),
    ) ||
    null
  );
}

/**
 * Sorts every row. status is "ready", "existing" (already on file: match is
 * the person), "repeat" (same person earlier in the file: repeatOf is that
 * row's index) or "problem" (problems says why).
 */
export function reviewRows(rows, mapping, people) {
  const seen = [];
  return rows.map((row, index) => {
    const customer = rowToCustomer(row, mapping);
    const problems = customerProblems(customer);
    const warnings = customerWarnings(customer);
    const base = { index, row, customer, problems, warnings };
    if (problems.length) return { ...base, status: "problem" };
    const match = matchExisting(people, customer);
    if (match) return { ...base, status: "existing", match };
    const earlier = matchExisting(seen, { ...customer, properties: undefined });
    if (earlier) return { ...base, status: "repeat", repeatOf: earlier.index };
    seen.push({ ...customer, index, properties: [{ address_line1: customer.address }] });
    return { ...base, status: "ready" };
  });
}

/**
 * What to fill in on someone already on file: only blanks, never overwrite.
 * profile is their customer_profiles row (or null).
 */
export function fillInChanges(person, profile, c) {
  const member = {};
  if (!person.phone && c.phone) member.phone = c.phone;
  const p = {};
  if (!profile?.company_name && c.company) p.company_name = c.company;
  if (!profile?.lead_source && c.lead_source) p.lead_source = c.lead_source;
  const have = Array.isArray(profile?.tags) ? profile.tags : [];
  const newTags = c.tags.filter((t) => !have.some((h) => String(h).toLowerCase() === t.toLowerCase()));
  if (newTags.length) p.tags = [...have, ...newTags];
  const sameStreet = (person.properties || []).some((h) => norm(h.address_line1) === norm(c.address));
  return { member, profile: p, addAddress: Boolean(c.address) && !sameStreet, note: c.notes };
}

/* ------------------------------------------------------------------ */
/* Writing CSV back out (rows to fix)                                  */
/* ------------------------------------------------------------------ */

const csvCell = (v) => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV text for these rows under the original headers, with a reason column. */
export function toCsv(headers, rows, reasons = []) {
  const head = reasons.length ? [...headers, "Why it wasn't imported"] : headers;
  const lines = [head, ...rows.map((r, i) => (reasons.length ? [...r, reasons[i] || ""] : r))];
  return lines.map((l) => l.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
