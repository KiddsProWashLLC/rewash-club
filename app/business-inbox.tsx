"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabase";
import { Icon } from "./theme/icons";
import { Empty, PageHead, StatusPill } from "./theme/ui";
import { useOpenTarget } from "./admin-links";

const fmt = (d: string) => new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const initials = (x: any) => (`${x?.members?.first_name?.[0] || x?.contact_name?.[0] || "?"}${x?.members?.last_name?.[0] || ""}`).toUpperCase();

export default function BusinessInbox({ organizationId, companyName: _companyName, showToast }: { organizationId: string; companyName: string; showToast: (s: string) => void }) {
  const [conversations, setConversations] = useState<any[]>([]), [selectedId, setSelectedId] = useState(""), [messages, setMessages] = useState<any[]>([]), [members, setMembers] = useState<any[]>([]), [preference, setPreference] = useState<any>(null), [query, setQuery] = useState(""), [filter, setFilter] = useState("all"), [body, setBody] = useState(""), [loading, setLoading] = useState(true), [sending, setSending] = useState(false), [newOpen, setNewOpen] = useState(false), [newMember, setNewMember] = useState("");
  const end = useRef<HTMLDivElement>(null);

  const loadConversations = async () => {
    const [{ data: conversationRows, error }, { data: memberRows, error: memberError }] = await Promise.all([
      supabase.from("conversations").select("*").eq("organization_id", organizationId).order("last_message_at", { ascending: false, nullsFirst: false }),
      supabase.from("members").select("id,first_name,last_name,email,phone,properties(address_line1,city,state),memberships(status,plan_name)").eq("organization_id", organizationId).order("first_name"),
    ]);
    if (error || memberError) showToast(`Inbox could not be loaded: ${(error || memberError)?.message}`);
    const memberById = new Map((memberRows || []).map((member: any) => [member.id, member]));
    const rows = (conversationRows || []).map((conversation: any) => ({ ...conversation, members: memberById.get(conversation.member_id) || null }));
    setConversations(rows);
    setMembers((memberRows || []).filter((member: any) => member.phone));
    setLoading(false);
  };

  const loadMessages = async (id: string) => {
    if (!id) { setMessages([]); return; }
    const { data, error } = await supabase.from("messages").select("*").eq("conversation_id", id).order("created_at");
    if (error) return showToast("Conversation could not be loaded.");
    setMessages(data || []);
    await supabase.from("conversation_read_state").upsert({ conversation_id: id, organization_id: organizationId, last_read_at: new Date().toISOString() });
    setTimeout(() => end.current?.scrollIntoView({ behavior: "smooth" }), 60);
  };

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
    const conversation = conversations.find((x) => x.id === selectedId);
    if (conversation?.member_id) supabase.from("customer_communication_preferences").select("*").eq("member_id", conversation.member_id).maybeSingle().then(({ data }) => setPreference(data));
    else setPreference(null);
  }, [selectedId, conversations]);

  const inboxRows = useMemo(() => {
    const linked = new Set(conversations.map((c) => c.member_id).filter(Boolean));
    const waiting = members.filter((m) => !linked.has(m.id)).map((m) => ({ id: `member-${m.id}`, member_id: m.id, channel: "sms", normalized_phone: m.phone, contact_name: `${m.first_name} ${m.last_name}`, status: "open", last_message_at: null, last_message_preview: "No messages yet — tap to start", members: m, isNew: true }));
    return [...conversations, ...waiting].sort((a, b) => String(b.last_message_at || "").localeCompare(String(a.last_message_at || "")) || String(a.contact_name || "").localeCompare(String(b.contact_name || "")));
  }, [conversations, members]);
  const active = conversations.find((x) => x.id === selectedId);
  const visible = useMemo(() => inboxRows.filter((c) => (filter === "all" || c.status === filter) && `${c.contact_name || ""} ${c.normalized_phone || ""} ${c.members?.first_name || ""} ${c.members?.last_name || ""} ${c.members?.email || ""}`.toLowerCase().includes(query.trim().toLowerCase())), [inboxRows, filter, query]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault(); if (!active || !body.trim() || sending) return;
    setSending(true);
    const { data, error } = await supabase.functions.invoke("send-sms", { body: { conversation_id: active.id, body: body.trim() } });
    setSending(false);
    if (error || !data?.ok) return showToast(data?.error?.message || error?.message || "Message could not be sent.");
    setBody(""); showToast("Message queued."); void loadMessages(active.id);
  };

  const openMemberConversation = async (member: any) => {
    if (!member?.phone) return showToast("Choose a customer with a mobile number.");
    const normalized = member.phone.replace(/\D/g, "").replace(/^(\d{10})$/, "+1$1").replace(/^(1\d{10})$/, "+$1");
    const { data, error } = await supabase.from("conversations").upsert({ organization_id: organizationId, member_id: member.id, channel: "sms", normalized_phone: normalized, contact_name: `${member.first_name} ${member.last_name}` }, { onConflict: "organization_id,channel,normalized_phone" }).select().single();
    if (error) return showToast(`Conversation could not be opened: ${error.message}`);
    setNewOpen(false); setSelectedId(data.id); void loadConversations();
  };
  const start = async () => openMemberConversation(members.find((m) => m.id === newMember));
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

  const assign = async () => {
    if (!active) return;
    const { data: { user } } = await supabase.auth.getUser(), value = active.assigned_auth_user_id ? null : user?.id || null;
    const { error } = await supabase.from("conversations").update({ assigned_auth_user_id: value, updated_at: new Date().toISOString() }).eq("id", active.id);
    if (error) return showToast("Assignment could not be updated.");
    showToast(value ? "Conversation assigned to you." : "Conversation unassigned."); void loadConversations();
  };

  const recordConsent = async () => {
    if (!active?.member_id || !confirm("Confirm this customer explicitly agreed to receive service-related SMS messages from your company.")) return;
    const row = { member_id: active.member_id, organization_id: organizationId, normalized_phone: active.normalized_phone, sms_consent_status: "opted_in", consent_source: "staff_documented", consent_note: "Customer consent confirmed by staff in ReWash inbox.", consent_captured_at: new Date().toISOString(), opted_out_at: null, updated_at: new Date().toISOString() };
    const { data, error } = await supabase.from("customer_communication_preferences").upsert(row).select().single();
    if (error) return showToast("Consent could not be recorded.");
    setPreference(data); showToast("SMS consent recorded.");
  };

  const who = (c: any) => c.members ? `${c.members.first_name} ${c.members.last_name}` : c.contact_name || c.normalized_phone;
  return <section className="ds-page inbox-page">
    <PageHead title="Inbox" subtitle="Text customers from your business number. Everyone with a mobile number is listed." actions={<button className="ds-btn ds-btn-primary" onClick={() => setNewOpen(true)}><Icon name="plus" size={16} />New message</button>} />
    {newOpen && <section className="ds-card"><div className="ds-card-body ds-inline-form">
      <label className="ds-field">Start a conversation with<select value={newMember} onChange={(e) => setNewMember(e.target.value)}><option value="">Choose a customer…</option>{members.map((m) => <option key={m.id} value={m.id}>{m.first_name} {m.last_name} · {m.phone}</option>)}</select></label>
      <div className="ds-form-actions" style={{ margin: 0 }}><button className="ds-btn ds-btn-ghost" onClick={() => setNewOpen(false)}>Cancel</button><button className="ds-btn ds-btn-primary" disabled={!newMember} onClick={start}>Open conversation</button></div>
    </div></section>}
    <div className={`ds-card ds-inbox3 ${active ? "has-active" : ""}`}>
      <aside className="ds-inbox-list">
        <div className="ds-inbox-tools">
          <span className="ds-search"><input aria-label="Search conversations" type="search" placeholder="Search customers…" value={query} onChange={(e) => setQuery(e.target.value)} /></span>
          <div className="ds-seg">{["all", "open", "closed"].map((x) => <button key={x} className={filter === x ? "active" : ""} onClick={() => setFilter(x)}>{x[0].toUpperCase() + x.slice(1)}</button>)}</div>
          <small className="ds-note">{visible.length} of {inboxRows.length} customers</small>
        </div>
        <div className="ds-list ds-inbox-rows">{loading ? <Empty>Loading inbox…</Empty> : visible.length ? visible.map((c) => <button className={`ds-route-pick ${selectedId === c.id ? "active" : ""}`} key={c.id} onClick={() => chooseConversation(c)}><span className="ds-avatar">{initials(c)}</span><span className="ds-item-body"><b>{who(c)}</b><small className="ds-ellipsis">{c.last_message_preview || "No messages yet"}</small></span><small className="ds-inbox-when">{c.last_message_at ? fmt(c.last_message_at) : "New"}</small></button>) : <Empty>No matching customers. Clear the search to see everyone.</Empty>}</div>
      </aside>
      <main className="ds-inbox-thread">{active ? <>
        <div className="ds-inbox-head">
          <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-inbox-back" aria-label="Back to conversations" onClick={() => setSelectedId("")}><Icon name="back" size={18} /></button>
          <span className="ds-avatar">{initials(active)}</span>
          <div className="ds-item-body"><b>{who(active)}</b><small>{active.normalized_phone}</small></div>
          <StatusPill status={active.status} />
          <button className="ds-btn ds-btn-sm" onClick={assign}>{active.assigned_auth_user_id ? "Unassign" : "Assign to me"}</button>
        </div>
        <div className="ds-thread">{messages.length ? messages.map((m) => <div key={m.id} className={m.direction === "inbound" ? "ds-bubble" : "ds-bubble ds-bubble-out"}>{m.body}<small>{m.is_automated ? "Automated · " : ""}{fmt(m.created_at)}{m.direction === "outbound" && ` · ${m.provider_status || "queued"}`}</small>{m.provider_error_message && <small className="ds-bubble-err">{m.provider_error_message}</small>}</div>) : <div className="ds-empty-state"><b>Start the conversation</b><br />Send a useful service update. Never send unsolicited marketing.</div>}<div ref={end} /></div>
        <form className="ds-composer ds-composer-sms" onSubmit={send}>
          <textarea aria-label="Text message" maxLength={1600} rows={2} placeholder={`Text ${active.contact_name || "customer"}…`} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="ds-composer-foot"><span className="ds-note">{body.length}/1600 · Customers can reply STOP to opt out</span><button className="ds-btn ds-btn-primary" disabled={sending || !body.trim()}>{sending ? "Sending…" : "Send text"}</button></div>
        </form>
      </> : <div className="ds-empty-state ds-inbox-choose"><Icon name="inbox" size={28} /><b>Select a customer</b><br />Pick someone on the left to see the thread.</div>}</main>
      <aside className="ds-inbox-context">{active && <>
        <div className="ds-inbox-person"><span className="ds-avatar ds-avatar-lg">{initials(active)}</span><b>{active.contact_name || `${active.members?.first_name || ""} ${active.members?.last_name || ""}`}</b><small>{active.members?.email || active.normalized_phone}</small></div>
        <dl className="ds-kv"><div><dt>Mobile</dt><dd>{active.normalized_phone}</dd></div><div><dt>Property</dt><dd>{active.members?.properties?.[0]?.address_line1 || "Not linked"}</dd></div><div><dt>Plan</dt><dd>{active.members?.memberships?.[0]?.plan_name || "Not linked"}</dd></div><div><dt>SMS consent</dt><dd>{preference?.sms_consent_status ? <StatusPill status={preference.sms_consent_status} tone={preference.sms_consent_status === "opted_in" ? "ok" : "warn"} label={preference.sms_consent_status.replaceAll("_", " ")} /> : "Not recorded"}</dd></div></dl>
        {active.member_id && preference?.sms_consent_status !== "opted_in" && <button className="ds-btn ds-btn-sm" style={{ width: "100%" }} onClick={recordConsent}>Record SMS consent</button>}
        <p className="ds-note">Replies, delivery updates, reminders and manual texts all stay in this thread for the whole team.</p>
      </>}</aside>
    </div>
  </section>;
}
