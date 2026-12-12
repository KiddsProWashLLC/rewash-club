import test from "node:test";
import assert from "node:assert/strict";
import {
  askCounts, cleanReviewSettings, describePlan, isGoogleLink, isReviewCode, nameMatches, reminderText, requestStatus,
  reviewAutomation, reviewCode, reviewSettingsProblem, reviewSteps, shortName, starNumber, writeReviewUrl,
} from "../supabase/functions/_shared/reviews.mjs";
import { automationProblem, fillTemplate, MERGE_FIELDS, stopReason, TRIGGERS } from "../supabase/functions/_shared/automations.mjs";

const URL_OK = "https://g.page/r/abc123/review";

test("default plan: wait, then 3 texts and 3 emails a few days apart", () => {
  const steps = reviewSteps({});
  assert.deepEqual(steps.map((s) => s.id), ["rv-wait-0", "rv-text-1", "rv-email-1", "rv-wait-1", "rv-text-2", "rv-email-2", "rv-wait-2", "rv-text-3", "rv-email-3"]);
  assert.equal(steps.filter((s) => s.type === "send_text").length, 3);
  assert.equal(steps.filter((s) => s.type === "send_email").length, 3);
  assert.deepEqual([steps[0].amount, steps[0].unit], [2, "hours"]);
  assert.deepEqual([steps[3].amount, steps[3].unit], [3, "days"]);
  assert.deepEqual(askCounts({}), { texts: 3, emails: 3 });
});

test("the form is clamped to at most 3 asks and real options", () => {
  const s = cleanReviewSettings({ attempts: 9, gap_days: 99, delay_hours: 7, trigger: "nope" });
  assert.equal(s.attempts, 3);
  assert.equal(s.gap_days, 14);
  assert.equal(s.delay_hours, 2);
  assert.equal(s.trigger, "service_completed");
  const one = reviewSteps({ attempts: 1, send_emails: false, delay_hours: 24 });
  assert.deepEqual(one.map((x) => x.type), ["wait", "send_text"]);
  assert.deepEqual([one[0].amount, one[0].unit], [1, "days"]);
});

test("the company's own words go out, reminders say so", () => {
  const steps = reviewSteps({ text_body: "Hi {first_name}, thanks! Review us: {review_link}", email_subject: "Thanks!", email_body: "Hi {first_name}\n{review_link}" });
  assert.equal(steps[1].body, "Hi {first_name}, thanks! Review us: {review_link}");
  assert.equal(steps[4].body, "Hi {first_name}, just a friendly reminder: thanks! Review us: {review_link}");
  assert.equal(steps[5].subject, "Reminder: Thanks!");
  const plain = reviewSteps({ remind_wording: false, text_body: "Review us {review_link}" });
  assert.equal(plain[4].body, "Review us {review_link}");
  assert.equal(reminderText("Please review {review_link}"), "Just a friendly reminder: please review {review_link}");
});

test("can't turn on without a link, or without {review_link} in the message", () => {
  assert.equal(reviewSettingsProblem({}, ""), "Add your Google review link first.");
  assert.match(reviewSettingsProblem({}, "ftp://x"), /https/);
  assert.equal(reviewSettingsProblem({}, URL_OK), "");
  assert.match(reviewSettingsProblem({ text_body: "Hi there" }, URL_OK), /review_link/);
  assert.match(reviewSettingsProblem({ send_texts: false, email_body: "no link" }, URL_OK), /review_link/);
  assert.match(reviewSettingsProblem({ send_texts: false, send_emails: false }, URL_OK), /texts, emails/);
});

test("the automation row stops on review, not on booking, and is valid", () => {
  const a = reviewAutomation({});
  assert.equal(a.system_key, "google_reviews");
  assert.equal(a.stop_on_review, true);
  assert.equal(a.stop_when_booked, false);
  assert.equal(a.allow_reentry, false);
  assert.ok(TRIGGERS.some((t) => t.key === a.trigger_type));
  assert.equal(automationProblem(a), "");
  assert.equal(reviewAutomation({ ask_again: true }).allow_reentry, true);
});

test("runs stop once they tapped Google or sent feedback", () => {
  const a = { stop_on_review: true, stop_on_reply: true };
  assert.equal(stopReason(a, { reviewed: "reviewed" }), "reviewed");
  assert.equal(stopReason(a, { reviewed: "feedback" }), "feedback");
  assert.equal(stopReason(a, { reviewed: "" }), "");
  assert.equal(stopReason({ stop_on_review: false }, { reviewed: "reviewed" }), "");
});

test("{review_link} is a merge field and fills in", () => {
  assert.ok(MERGE_FIELDS.some(([k]) => k === "{review_link}"));
  assert.equal(fillTemplate("Review: {review_link}", { review_link: "https://x.co/r/AAAAAAAAAA" }), "Review: https://x.co/r/AAAAAAAAAA");
  assert.ok(["visit_completed", "service_completed"].every((k) => TRIGGERS.some((t) => t.key === k)));
});

test("links, codes, names and stars", () => {
  assert.equal(writeReviewUrl("ChIJabc"), "https://search.google.com/local/writereview?placeid=ChIJabc");
  assert.ok(isGoogleLink(URL_OK));
  assert.ok(isGoogleLink("https://search.google.com/local/writereview?placeid=x"));
  assert.ok(!isGoogleLink("https://facebook.com/x"));
  const code = reviewCode();
  assert.ok(isReviewCode(code), code);
  assert.notEqual(reviewCode(), code);
  assert.ok(!isReviewCode("abc"));
  assert.equal(shortName("Jane Marie Doe"), "Jane D.");
  assert.equal(shortName("Cher"), "Cher");
  assert.equal(starNumber("FOUR"), 4);
  assert.equal(starNumber(5), 5);
  assert.equal(starNumber("STAR_RATING_UNSPECIFIED"), 0);
});

test("matches Google reviewer names to customers, not first names alone", () => {
  const p = { first_name: "Jane", last_name: "Doe" };
  assert.ok(nameMatches("Jane Doe", p));
  assert.ok(nameMatches("jane d.", p));
  assert.ok(nameMatches("Doe Jane", p));
  assert.ok(nameMatches("José Doe", { first_name: "Jose", last_name: "Doe" }));
  assert.ok(!nameMatches("Jane", p));
  assert.ok(!nameMatches("Jane Smith", p));
  assert.ok(!nameMatches("John Doe", p));
});

test("plan summary and request status read plainly", () => {
  assert.match(describePlan({}), /ask again every 3 days, 3 times in all/);
  assert.match(describePlan({ attempts: 1 }), /Just once/);
  assert.equal(requestStatus({ clicked_at: "x" }).key, "clicked");
  assert.equal(requestStatus({ feedback_at: "x" }).key, "feedback");
  assert.equal(requestStatus({}).key, "sent");
});
