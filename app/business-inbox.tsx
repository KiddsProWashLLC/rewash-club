"use client";
import { textingLockButton, textingLockText, textingLockTitle, type TextingLock } from "./texting-lock";
import { companyTimeZone } from "./company-time.mjs";
import { fetchAll } from "./fetch-all";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabase";
import { Icon } from "./theme/icons";
import { Empty, PageHead, StatusPill } from "./theme/ui";
import { useOpenTarget } from "./admin-links";
import { useSubpage } from "./nav-stack";
import "./theme/inbox.css";

const time = (d: string) => new Date(d).toLocaleTimeString("en-US", { timeZone: companyTimeZone(), hour: "numeric", minute: "2-digit" });
const dayKey = (d: string) => new Date(d).toLocaleDateString("en-CA", { timeZone: companyTimeZone() });
const dayLabel = (d: string) => {
  const key = dayKey(d), today = dayKey(new Date().toISOString()), yesterday = dayKey(new Date(Date.now() - 86400000).toISOString());
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";
  return new Date(d).toLocaleDateString("en-US", { timeZone: companyTimeZone(), weekday: "short", month: "short", day: "numeric" });
};
// List time: 3:14 PM today, Tue this week, Dec 2 before that.
const when = (d: string) => {
  const age = Date.now() - new Date(d).getTime();
  if (dayKey(d) === dayKey(new Date().toISOString())) return time(d);
  if (age < 6 * 86400000) return new Date(d).toLocaleDateString("en-US", { timeZone: companyTimeZone(), weekday: "short" });
  return new Date(d).toLocaleDateString("en-US", { timeZone: companyTimeZone(), month: "short", day: "numeric" });
};
// +19195550123 -> (919) 555-0123
export const prettyPhone = (value?: string | null) => {
  const digits = String(value || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : value || "";
};
const initials = (x: any) => (`${x?.members?.first_name?.[0] || x?.contact_name?.[0] || "?"}${x?.members?.last_name?.[0] || ""}`).toUpperCase();
const firstName = (x: any) => x?.members?.first_name || String(x?.contact_name || "").split(" ")[0] || "this customer";

// supabase.functions.invoke hides the function's own error behind
// "Edge Function returned a non-2xx status code". Read the real reason.
async function functionFailure(error: any, data: any): Promise<{ code: string; message: string }> {
  if (data?.error?.message) return { code: data.error.code || "", message: data.error.message };
  try {
    const details = await error?.context?.json?.();
    if (details?.error?.message) return { code: details.error.code || "", message: details.error.message };
    if (typeof details?.error === "string") return { code: "", message: details.error };
    if (typeof details?.message === "string") return { code: "", message: details.message };
  } catch {
    /* not JSON */
  }
  const status = error?.context?.status;
  return { code: "", message: status ? `The text could not be sent (error ${status}). Try again in a minute.` : "The text could not be sent. Check your connection and try again." };
}

const STATUS_LABEL: Record<string, string> = { queued: "Sending", accepted: "Sending", sending: "Sending", sent: "Sent", delivered: "Delivered", undelivered: "Not delivered", failed: "Failed", received: "" };

export default function BusinessInbox({ organizationId, companyName: _companyName, showToast, navigate, textingLock = null }: { organizationId: string; companyName: string; showToast: (s: string) => void; navigate?: (section: string) => void; textingLock?: TextingLock }) {
  const [conversations, setConversations] = useState<any[]>([]), [selectedId, setSelectedId] = useState(""), [messages, setMessages] = useState<any[]>([]), [members, setMembers] = useState<any[]>([]), [preference, setPreference] = useState<any>(null), [query, setQuery] = useState(""), [filter, setFilter] = useState("all"), [body, setBody] = useState(""), [loading, setLoading] = useState(true), [sending, setSending] = useState(false), [newOpen, setNewOpen] = useState(false), [pickQuery, setPickQuery] = useState(""), [sendError, setSendError] = useState<{ code: string; message: string } | null>(null), [texting, setTexting] = useState<{ ready: boolean; checked: boolean }>({ ready: true, checked: false });
  const threadRef = useRef<HTMLDivElement>(null), inputRef = useRef<HTMLTextAreaElement>(null);

  const loadConversations = async () => {
    const [{ data: conversationRows, error }, { data: memberRows, error: memberError }] = await Promise.all([
      fetchAll(() => supabase.from("conversations").select("*").eq("organization_id", organizationId).order("last_message_at", { ascending: false, nullsFirst: false }).order("id")),
      fetchAll(() => supabase.from("members").select("id,first_name,last_name,email,phone,properties(address_line1,city,state),memberships(status,plan_name)").eq("organization_id", organizationId).order("first_name").order("id")),
    ]);
    if (error || memberError) showToast(`Inbox could not be loaded: ${(error || memberError)?.message}`);
    const memberById = new Map((memberRows || []).map((member: any) => [member.id, member]));
    const rows = (conversationRows || []).map((conversation: any) => ({ ...conversation, members: memberById.get(conversation.member_id) || null }));
    setConversations(rows);
    setMembers((memberRows || []).filter((member: any) => member.phone));
    setLoading(false);
  };

  const scrollToEnd = (smooth = false) => requestAnimationFrame(() => { const el = threadRef.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" }); });
  const loadMessages = async (id: string) => {
    if (!id) { setMessages([]); return; }
    const { data, error } = await supabase.from("messages").select("*").eq("conversation_id", id).order("created_at");
    if (error) return showToast("Conversation could not be loaded.");
    setMessages(data || []);
    await supabase.from("conversation_read_state").upsert({ conversation_id: id, organization_id: organizationId, last_read_at: new Date().toISOString() });
  };
  useLayoutEffect(() => { scrollToEnd(); }, [messages.length, selectedId, Boolean(sendError)]);

  // Is the company's texting number live? Checked up front so the composer
  // can say so instead of failing on Send.
  useEffect(() => {
    void Promise.all([
      supabase.from("organization_messaging_settings").select("status,outbound_enabled,messaging_service_sid").eq("organization_id", organizationId).maybeSingle(),
      supabase.from("organization_phone_numbers").select("phone_number").eq("organization_id", organizationId).eq("is_primary", true).eq("status", "active").maybeSingle(),
    ]).then(([settings, number]) => {
      if (settings.error || number.error) return setTexting({ ready: true, checked: false });
      const s = settings.data;
      setTexting({ ready: Boolean(s?.outbound_enabled && s?.status === "active" && s?.messaging_service_sid && number.data?.phone_number), checked: true });
    });
  }, [organizationId]);

  useEffect(() => {
    setLoading(true);
    void loadConversations();
    const channel = supabase.channel(`sms-inbox-${organizationId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations", filter: `organization_id=eq.${organizationId}` }, () => void loadConversations())
      .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `organization_id=eq.${organizationId}` }, (payload) => { const row = (payload.new || payload.old) as any; if (row?.conversation_id === selectedId) void loadMessages(selectedId); void loadConversations(); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [organizationId, selectedId]);

  useEffect(() => {
    void loadMessages(selectedId);
    setSendError(null);
  }, [selectedId]);
  // An open conversation is a page of its own: back (or the iPhone edge
  // swipe) returns to the list instead of leaving the Inbox.
  useSubpage("Inbox", () => setSelectedId(""), { active: Boolean(selectedId) });
  const activeMemberId = conversations.find((x) => x.id === selectedId)?.member_id || "";
  useEffect(() => {
    setPreference(null);
    if (activeMemberId) supabase.from("customer_communication_preferences").select("*").eq("member_id", activeMemberId).maybeSingle().then(({ data }) => setPreference(data));
  }, [activeMemberId]);

  const inboxRows = useMemo(() => {
    const linked = new Set(conversations.map((c) => c.member_id).filter(Boolean));
    const waiting = members.filter((m) => !linked.has(m.id)).map((m) => ({ id: `member-${m.id}`, member_id: m.id, channel: "sms", normalized_phone: m.phone, contact_name: `${m.first_name} ${m.last_name}`, status: "open", last_message_at: null, last_message_preview: "", members: m, isNew: true }));
    return [...conversations, ...waiting].sort((a, b) => String(b.last_message_at || "").localeCompare(String(a.last_message_at || "")) || String(a.contact_name || "").localeCompare(String(b.contact_name || "")));
  }, [conversations, members]);
  const active = conversations.find((x) => x.id === selectedId);
  const visible = useMemo(() => inboxRows.filter((c) => (filter === "all" || c.status === filter) && `${c.contact_name || ""} ${c.normalized_phone || ""} ${c.members?.first_name || ""} ${c.members?.last_name || ""} ${c.members?.email || ""}`.toLowerCase().includes(query.trim().toLowerCase())), [inboxRows, filter, query]);
  const pickList = useMemo(() => { const q = pickQuery.trim().toLowerCase(), digits = q.replace(/\D/g, ""); return members.filter((m) => !q || `${m.first_name} ${m.last_name} ${m.email || ""}`.toLowerCase().includes(q) || (digits.length > 2 && String(m.phone).replace(/\D/g, "").includes(digits))); }, [members, pickQuery]);

  const consent = preference?.sms_consent_status as string | undefined;
  const blocker: null | { tone: "warn" | "bad"; title: string; text: string; action?: { label: string; run: () => void } } =
    texting.checked && !texting.ready && textingLock ? { tone: "warn", title: textingLockTitle(textingLock), text: textingLockText(textingLock), action: navigate ? { label: textingLockButton(textingLock), run: () => navigate("Billing") } : undefined }
    : texting.checked && !texting.ready ? { tone: "warn", title: "Texting isn't turned on yet", text: "Your business number needs to finish setup and carrier approval before texts can go out.", action: navigate ? { label: "Finish setup", run: () => navigate("Communications") } : undefined }
    : active?.member_id && consent === "opted_out" ? { tone: "bad", title: `${firstName(active)} replied STOP`, text: "They opted out of texts. You can't text them unless they text START to your number." }
    : active?.member_id && consent !== "opted_in" ? { tone: "warn", title: `${firstName(active)} hasn't agreed to texts yet`, text: "Record their OK to receive service texts before you send one.", action: { label: "Record consent", run: () => void recordConsent() } }
    : null;

  const send = async (e?: React.FormEvent) => {
    e?.preventDefault(); if (!active || !body.trim() || sending || blocker) return;
    setSending(true); setSendError(null);
    const { data, error } = await supabase.functions.invoke("send-sms", { body: { conversation_id: active.id, body: body.trim() } });
    setSending(false);
    if (error || !data?.ok) {
      const failure = await functionFailure(error, data);
      setSendError(failure);
      if (failure.code === "consent_required") setPreference((p: any) => ({ ...(p || {}), sms_consent_status: p?.sms_consent_status === "opted_out" ? "opted_out" : "not_recorded" }));
      if (failure.code === "messaging_not_active") setTexting({ ready: false, checked: true });
      return;
    }
    setBody(""); void loadMessages(active.id); inputRef.current?.focus();
  };
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends on a computer; on a phone the return key makes a new line.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(hover: hover) and (pointer: fine)").matches) { e.preventDefault(); void send(); }
  };
  // The box grows with the message, up to about six lines.
  useLayoutEffect(() => { const el = inputRef.current; if (!el) return; el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 160)}px`; }, [body, selectedId]);

  const openMemberConversation = async (member: any) => {
    if (!member?.phone) return showToast("Choose a customer with a mobile number.");
    const normalized = member.phone.replace(/\D/g, "").replace(/^(\d{10})$/, "+1$1").replace(/^(1\d{10})$/, "+$1");
    const { data, error } = await supabase.from("conversations").upsert({ organization_id: organizationId, member_id: member.id, channel: "sms", normalized_phone: normalized, contact_name: `${member.first_name} ${member.last_name}` }, { onConflict: "organization_id,channel,normalized_phone" }).select().single();
    if (error) return showToast(`Conversation could not be opened: ${error.message}`);
    setNewOpen(false); setPickQuery(""); setSelectedId(data.id); void loadConversations();
  };
  // An alert about a text opens that customer's conversation.
  useOpenTarget("Inbox", !loading, (target) => {
    const conversation = conversations.find((c) => c.member_id === target.memberId);
    if (conversation) setSelectedId(conversation.id);
    else if (target.memberId) {
      const member = members.find((m) => m.id === target.memberId);
      if (member) void openMemberConversation(member);
      else showToast("That customer has no text conversation yet.");
    }
  });
  const chooseConversation = (conversation: any) => conversation.isNew ? void openMemberConversation(conversation.members) : setSelectedId(conversation.id);
  useEffect(() => {
    if (!newOpen) return;
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") setNewOpen(false); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [newOpen]);

  const assign = async () => {
    if (!active) return;
    const { data: { user } } = await supabase.auth.getUser(), value = active.assigned_auth_user_id ? null : user?.id || null;
    const { error } = await supabase.from("conversations").update({ assigned_auth_user_id: value, updated_at: new Date().toISOString() }).eq("id", active.id);
    if (error) return showToast("Assignment could not be updated.");
    showToast(value ? "Conversation assigned to you." : "Conversation unassigned."); void loadConversations();
  };

  async function recordConsent() {
    // A customer who texted STOP opts back in by texting START, never by staff.
    if (preference?.sms_consent_status === "opted_out")
      return showToast(`${firstName(active)} texted STOP. They can text START to your number to get texts again.`);
    if (!active?.member_id || !confirm(`Confirm ${firstName(active)} told you it's OK to text them about their service.`)) return;
    const row = { member_id: active.member_id, organization_id: organizationId, normalized_phone: active.normalized_phone, sms_consent_status: "opted_in", consent_source: "staff_documented", consent_note: "Customer consent confirmed by staff in ReWash inbox.", consent_captured_at: new Date().toISOString(), opted_out_at: null, updated_at: new Date().toISOString() };
    const { data, error } = await supabase.from("customer_communication_preferences").upsert(row).select().single();
    if (error) return showToast("Consent could not be recorded.");
    setPreference(data); setSendError(null); showToast("Text consent recorded."); inputRef.current?.focus();
  }

  const who = (c: any) => c.members ? `${c.members.first_name} ${c.members.last_name}` : c.contact_name || prettyPhone(c.normalized_phone);
  const thread = useMemo(() => {
    const out: ({ kind: "day"; key: string; label: string } | { kind: "msg"; m: any })[] = [];
    let last = "";
    for (const m of messages) { const k = dayKey(m.created_at); if (k !== last) { out.push({ kind: "day", key: k, label: dayLabel(m.created_at) }); last = k; } out.push({ kind: "msg", m }); }
    return out;
  }, [messages]);

  return <section className={`ds-page inbox-page rw-inbox ${active ? "has-active" : ""}`}>
    <PageHead title="Inbox" subtitle="Text customers from your business number." actions={<button className="ds-btn ds-btn-primary" onClick={() => setNewOpen(true)}><Icon name="plus" size={16} />New message</button>} />

    {newOpen && <div className="ds-modal-layer rw-pick-layer" role="dialog" aria-modal="true" aria-label="New message">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={() => setNewOpen(false)} />
      <div className="ds-modal rw-pick">
        <div className="rw-pick-head">
          <h2>New message</h2>
          <button className="ds-btn ds-btn-ghost ds-icon-btn rw-round" aria-label="Close" onClick={() => setNewOpen(false)}><Icon name="close" size={18} /></button>
        </div>
        <label className="rw-pick-search"><span>To:</span><input autoFocus type="search" placeholder="Name or phone number" value={pickQuery} onChange={(e) => setPickQuery(e.target.value)} /></label>
        <div className="rw-pick-list">{pickList.length ? pickList.map((m) => <button key={m.id} className="rw-pick-row" onClick={() => void openMemberConversation(m)}>
          <span className="ds-avatar">{`${m.first_name?.[0] || ""}${m.last_name?.[0] || ""}`.toUpperCase()}</span>
          <span className="rw-pick-text"><b>{m.first_name} {m.last_name}</b><small>{prettyPhone(m.phone)}</small></span>
          <Icon name="chevron" size={16} />
        </button>) : <p className="rw-pick-empty">{members.length ? "No customer matches that search." : "No customers have a mobile number yet. Add one on their member page."}</p>}</div>
      </div>
    </div>}

    <div className={`ds-card ds-inbox3 ${active ? "has-active" : ""}`}>
      <aside className="ds-inbox-list">
        <div className="ds-inbox-tools">
          <span className="ds-search"><input aria-label="Search conversations" type="search" placeholder="Search customers" value={query} onChange={(e) => setQuery(e.target.value)} /></span>
          <div className="ds-seg">{["all", "open", "closed"].map((x) => <button key={x} className={filter === x ? "active" : ""} onClick={() => setFilter(x)}>{x[0].toUpperCase() + x.slice(1)}</button>)}</div>
        </div>
        <div className="ds-list ds-inbox-rows">{loading ? <Empty>Loading inbox…</Empty> : visible.length ? visible.map((c) => <button className={`rw-row ${selectedId === c.id ? "active" : ""} ${c.isNew ? "is-new" : ""}`} key={c.id} onClick={() => chooseConversation(c)}>
          <span className="ds-avatar">{initials(c)}</span>
          <span className="rw-row-text">
            <span className="rw-row-top"><b>{who(c)}</b><small>{c.last_message_at ? when(c.last_message_at) : ""}</small></span>
            <small className="rw-row-preview">{c.isNew ? prettyPhone(c.normalized_phone) : c.last_message_preview || "No messages yet"}</small>
          </span>
        </button>) : <Empty>No matching customers. Clear the search to see everyone.</Empty>}</div>
      </aside>

      <main className="ds-inbox-thread">{active ? <>
        <div className="rw-thread-head">
          <button className="ds-btn ds-btn-ghost ds-icon-btn ds-inbox-back rw-round" aria-label="Back to conversations" onClick={() => setSelectedId("")}><Icon name="back" size={20} /></button>
          <span className="ds-avatar">{initials(active)}</span>
          <div className="rw-thread-who"><b>{who(active)}</b><small>{prettyPhone(active.normalized_phone)}{active.status === "closed" ? " · Closed" : ""}</small></div>
          <button className="ds-btn ds-btn-sm rw-assign" onClick={assign}>{active.assigned_auth_user_id ? "Unassign" : "Assign to me"}</button>
        </div>
        <div className="rw-thread" ref={threadRef}>{messages.length ? thread.map((item) => item.kind === "day" ? <div className="rw-day" key={`d-${item.key}`}><span>{item.label}</span></div> : (() => {
          const m = item.m, out = m.direction !== "inbound", status = out ? m.provider_status || "queued" : "", failed = ["failed", "undelivered"].includes(status);
          return <div key={m.id} className={`rw-msg ${out ? "out" : "in"} ${failed ? "failed" : ""}`}>
            <div className="rw-bubble">{m.body}</div>
            <div className="rw-meta">{m.is_automated ? "Automatic · " : ""}{time(m.created_at)}{out && STATUS_LABEL[status] !== "" ? ` · ${STATUS_LABEL[status] || status}` : ""}</div>
            {m.provider_error_message && <div className="rw-meta rw-meta-err">{m.provider_error_message}</div>}
          </div>;
        })()) : <div className="rw-thread-empty"><span className="ds-avatar ds-avatar-lg">{initials(active)}</span><b>{who(active)}</b><small>No texts yet. Send a quick service update to start.</small></div>}</div>

        {blocker ? <div className={`rw-notice rw-notice-${blocker.tone}`}>
          <Icon name="alert" size={18} />
          <div><b>{blocker.title}</b><span>{blocker.text}</span></div>
          {blocker.action && <button className="ds-btn ds-btn-sm ds-btn-primary" onClick={blocker.action.run}>{blocker.action.label}</button>}
        </div> : sendError && <div className="rw-notice rw-notice-bad" role="alert">
          <Icon name="alert" size={18} />
          <div><b>Text not sent</b><span>{sendError.message}</span></div>
          <button className="ds-btn ds-btn-ghost ds-icon-btn rw-round" aria-label="Dismiss" onClick={() => setSendError(null)}><Icon name="close" size={16} /></button>
        </div>}

        <form className="rw-composer" onSubmit={send}>
          <div className="rw-compose-box">
            <textarea ref={inputRef} aria-label="Text message" maxLength={1600} rows={1} disabled={Boolean(blocker)} placeholder={blocker ? "Texting is paused for this customer" : "Text message"} value={body} onChange={(e) => { setBody(e.target.value); if (sendError) setSendError(null); }} onKeyDown={onKey} />
            <button className="rw-send" aria-label="Send text" disabled={sending || !body.trim() || Boolean(blocker)}>{sending ? <span className="rw-spin" /> : <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>}</button>
          </div>
          <small className="rw-compose-note">{body.length > 140 ? `${body.length}/1600 · ` : ""}Customers can reply STOP to opt out.</small>
        </form>
      </> : <div className="ds-empty-state ds-inbox-choose"><Icon name="inbox" size={28} /><b>Pick a conversation</b><span>Or start a new one with New message.</span></div>}</main>

      <aside className="ds-inbox-context">{active && <>
        <div className="ds-inbox-person"><span className="ds-avatar ds-avatar-lg">{initials(active)}</span><b>{who(active)}</b><small>{active.members?.email || prettyPhone(active.normalized_phone)}</small></div>
        <dl className="ds-kv"><div><dt>Mobile</dt><dd>{prettyPhone(active.normalized_phone)}</dd></div><div><dt>Property</dt><dd>{active.members?.properties?.[0]?.address_line1 || "Not linked"}</dd></div><div><dt>Plan</dt><dd>{active.members?.memberships?.[0]?.plan_name || "Not linked"}</dd></div><div><dt>Text consent</dt><dd>{consent ? <StatusPill status={consent} tone={consent === "opted_in" ? "ok" : "warn"} label={consent === "opted_in" ? "Agreed" : consent === "opted_out" ? "Opted out" : consent.replaceAll("_", " ")} /> : "Not recorded"}</dd></div><div><dt>Status</dt><dd><StatusPill status={active.status} /></dd></div></dl>
        {active.member_id && consent !== "opted_in" && consent !== "opted_out" && <button className="ds-btn ds-btn-sm" style={{ width: "100%" }} onClick={() => void recordConsent()}>Record text consent</button>}
        <p className="ds-note">Replies, delivery updates, reminders and manual texts all stay in this thread for the whole team.</p>
      </>}</aside>
    </div>
  </section>;
}
