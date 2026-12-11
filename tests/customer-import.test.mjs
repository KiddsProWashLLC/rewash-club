import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanEmail,
  cleanPhone,
  cleanSquareFeet,
  cleanState,
  cleanZip,
  fillInChanges,
  guessMapping,
  readTable,
  reviewRows,
  rowToCustomer,
  splitAddress,
  splitName,
  splitTags,
  toCsv,
} from "../supabase/functions/_shared/customer-import.mjs";

test("reads CSV with quotes, commas and line breaks inside cells", () => {
  const t = readTable('\uFEFFName,Notes,Phone\r\n"Smith, John","Dog in yard\nuse side gate",555-123-4567\r\n\r\nJane Doe,"Said ""call first""",\n');
  assert.deepEqual(t.headers, ["Name", "Notes", "Phone"]);
  assert.equal(t.rows.length, 2);
  assert.deepEqual(t.rows[0], ["Smith, John", "Dog in yard\nuse side gate", "555-123-4567"]);
  assert.deepEqual(t.rows[1], ["Jane Doe", 'Said "call first"', ""]);
});

test("reads rows pasted from a spreadsheet (tabs) and semicolon files", () => {
  assert.deepEqual(readTable("First\tLast\nAnn\tLee\n").rows, [["Ann", "Lee"]]);
  assert.deepEqual(readTable("First;Last\nAnn;Lee\n").rows, [["Ann", "Lee"]]);
});

test("guesses Jobber client export columns, preferring the service address", () => {
  const headers = [
    "J-ID", "Display Name", "Title", "First name", "Last name", "Company name", "Main phone #s", "Mobile phone #s", "E-mails",
    "Tags", "Billing street 1", "Billing street 2", "Billing city", "Billing state", "Billing zip code",
    "Service street 1", "Service street 2", "Service city", "Service state", "Service zip code", "Lead source", "Created date",
  ];
  const m = guessMapping(headers);
  const at = (h) => m[headers.indexOf(h)];
  assert.equal(at("J-ID"), "");
  assert.equal(at("Display Name"), "");
  assert.equal(at("First name"), "first_name");
  assert.equal(at("Last name"), "last_name");
  assert.equal(at("Company name"), "company");
  assert.equal(at("Main phone #s"), "alt_phone");
  assert.equal(at("Mobile phone #s"), "phone");
  assert.equal(at("E-mails"), "email");
  assert.equal(at("Tags"), "tags");
  assert.equal(at("Service street 1"), "address");
  assert.equal(at("Service street 2"), "address2");
  assert.equal(at("Service city"), "city");
  assert.equal(at("Service state"), "state");
  assert.equal(at("Service zip code"), "zip");
  assert.equal(at("Billing street 1"), "billing_address");
  assert.equal(at("Billing street 2"), "");
  assert.equal(at("Billing city"), "billing_city");
  assert.equal(at("Lead source"), "lead_source");
  assert.equal(at("Created date"), "");
});

test("guesses Housecall Pro style columns", () => {
  const headers = ["First Name", "Last Name", "Email", "Mobile Number", "Home Number", "Address", "Address 2", "City", "State", "Zip", "Tags", "Notes", "Lead Source"];
  assert.deepEqual(guessMapping(headers), [
    "first_name", "last_name", "email", "phone", "alt_phone", "address", "address2", "city", "state", "zip", "tags", "notes", "lead_source",
  ]);
});

test("a billing-only address becomes the service address", () => {
  assert.deepEqual(guessMapping(["Name", "Billing Address", "Billing City", "Billing State", "Billing Zip"]), ["full_name", "address", "city", "state", "zip"]);
});

test("cleans cells", () => {
  assert.equal(cleanEmail("JOHN@Example.com, other@x.com"), "john@example.com");
  assert.equal(cleanEmail("not an email"), "");
  assert.equal(cleanPhone("+1 (555) 123-4567"), "(555) 123-4567");
  assert.equal(cleanPhone("Main: 555.222.3333 ext 4; Cell: 555-999-0000"), "(555) 222-3333");
  assert.equal(cleanPhone("12345"), "");
  assert.equal(cleanState("texas"), "TX");
  assert.equal(cleanState("tx"), "TX");
  assert.equal(cleanZip("2134"), "02134");
  assert.equal(cleanZip("75001-1234"), "75001");
  assert.equal(cleanSquareFeet("2,350 sq ft"), 2350);
  assert.equal(cleanSquareFeet("2.3k"), 2300);
  assert.equal(cleanSquareFeet("n/a"), null);
  assert.deepEqual(splitTags("VIP; vip, Driveway | "), ["VIP", "Driveway"]);
  assert.deepEqual(splitName("Smith, John"), { first: "John", last: "Smith" });
  assert.deepEqual(splitName("John & Mary Smith"), { first: "John & Mary", last: "Smith" });
});

test("splits a whole address in one cell", () => {
  assert.deepEqual(splitAddress("123 Main St, Springfield, IL 62701"), { line1: "123 Main St", city: "Springfield", state: "IL", zip: "62701" });
  assert.deepEqual(splitAddress("9 Oak Ave, Apt 2, Austin, Texas 78701, USA"), { line1: "9 Oak Ave, Apt 2", city: "Austin", state: "TX", zip: "78701" });
  assert.deepEqual(splitAddress("55 Elm Rd"), { line1: "55 Elm Rd", city: "", state: "", zip: "" });
  // "Street, City ST ZIP" with no comma before the state.
  assert.deepEqual(splitAddress("123 Main St, Dacula GA 30019"), { line1: "123 Main St", city: "Dacula", state: "GA", zip: "30019" });
  assert.deepEqual(splitAddress("1 A St, New York New York 10001"), { line1: "1 A St", city: "New York", state: "NY", zip: "10001" });
  assert.deepEqual(splitAddress("9 Elm St, Suite B"), { line1: "9 Elm St", city: "Suite B", state: "", zip: "" });
});

test("turns a row into a customer", () => {
  const mapping = ["full_name", "email", "phone", "full_address", "address2", "tags", "notes", "notes", "square_feet", "billing_address", "company"];
  const c = rowToCustomer(["Lee, Ann", "ann@x.com", "555 111 2222", "4 Pine Ct, Dallas, TX 75201", "3B", "VIP", "Back gate", "Big dog", "2,000", "PO Box 9", ""], mapping);
  assert.equal(c.first_name, "Ann");
  assert.equal(c.last_name, "Lee");
  assert.equal(c.address, "4 Pine Ct #3B");
  assert.equal(c.city, "Dallas");
  assert.equal(c.state, "TX");
  assert.equal(c.zip, "75201");
  assert.equal(c.phone, "(555) 111-2222");
  assert.deepEqual(c.tags, ["VIP"]);
  assert.equal(c.notes, "Back gate\nBig dog");
  assert.equal(c.square_feet, 2000);
  assert.equal(c.billing.address, "PO Box 9");
});

test("a company with no person's name still gets a name", () => {
  const c = rowToCustomer(["", "Acme HOA", "a@acme.com"], ["full_name", "company", "email"]);
  assert.equal(c.first_name, "Acme");
  assert.equal(c.last_name, "HOA");
  assert.equal(c.company, "Acme HOA");
});

test("sorts rows into ready, already on file, repeated and needs fixing", () => {
  const mapping = ["first_name", "last_name", "email", "phone", "address"];
  const rows = [
    ["Ann", "Lee", "ann@x.com", "5551112222", "1 A St"],
    ["Bob", "Ray", "BOB@x.com", "", "2 B St"],
    ["Ann", "Lee", "ann2@x.com", "555-111-2222", "1 A St"],
    ["Cy", "Fox", "", "", "3 C St"],
    ["Di", "Ng", "di@x", "", ""],
    ["Ed", "Oz", "ed@x.com", "", "5 E St"],
  ];
  const people = [{ id: "m1", email: "bob@x.com", phone: "", first_name: "Bob", last_name: "Ray", properties: [] }];
  const r = reviewRows(rows, mapping, people);
  assert.deepEqual(r.map((x) => x.status), ["ready", "existing", "repeat", "problem", "problem", "ready"]);
  assert.equal(r[1].match.id, "m1");
  assert.equal(r[2].repeatOf, 0);
  assert.deepEqual(r[3].problems, ["No email"]);
  assert.deepEqual(r[4].problems, ['Email "di@x" doesn\'t look right', "No street address"]);
});

test("filling in someone on file only adds what's blank", () => {
  const person = { phone: "", properties: [{ address_line1: "1 A St" }] };
  const profile = { company_name: "Keep Co", lead_source: "", tags: ["VIP"] };
  const c = { phone: "(555) 111-2222", company: "New Co", lead_source: "Google", tags: ["vip", "Imported"], address: "1 a st", notes: "Hi" };
  assert.deepEqual(fillInChanges(person, profile, c), {
    member: { phone: "(555) 111-2222" },
    profile: { lead_source: "Google", tags: ["VIP", "Imported"] },
    addAddress: false,
    note: "Hi",
  });
  assert.equal(fillInChanges({ ...person, phone: "x" }, null, { ...c, address: "9 Z St", tags: [] }).addAddress, true);
});

test("writes rows to fix back out as CSV", () => {
  assert.equal(toCsv(["Name", "Email"], [["Lee, Ann", ""]], ["No email"]), 'Name,Email,Why it wasn\'t imported\r\n"Lee, Ann",,No email\r\n');
});
