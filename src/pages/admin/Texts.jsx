import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, Copy, ImagePlus, Loader2, Send, UserPlus, Users, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useOrg } from "@/lib/org";
import { api, supabase } from "@/lib/supabase";

// Group texting through Connext: every conversation, a send box, and the call-list sheet hookup.
// Server code is the "texts" function; incoming texts reach it straight from Connext.
const texts = (action, payload = {}) => api(action, payload, "texts");
const fmtPhone = (p) => (/^\d{10}$/.test(p || "") ? `${p.slice(0, 3)}-${p.slice(3, 6)}-${p.slice(6)}` : p || "");
const when = (t) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const GROUP = "group";

function useTextData(orgId) {
  const contacts = useQuery({
    queryKey: ["text_contacts", orgId],
    queryFn: async () => (await supabase.from("text_contacts").select("name, full_name, phone").eq("org_id", orgId).order("created_at")).data || [],
    refetchInterval: 30000,
  });
  const messages = useQuery({
    queryKey: ["text_messages", orgId],
    queryFn: async () => {
      const { data, error } = await supabase.from("text_messages").select("*").eq("org_id", orgId).order("created_at", { ascending: false }).limit(800);
      if (error) throw error;
      return (data || []).reverse();
    },
    refetchInterval: 5000,
  });
  return { contacts: contacts.data || [], messages: messages.data || [], loading: messages.isLoading };
}

export default function Texts() {
  const { org } = useOrg();
  const { data: status, refetch: refetchStatus } = useQuery({ queryKey: ["texts_status", org.id], queryFn: () => texts("texts_status", { org_id: org.id }), refetchInterval: 30000 });
  const { contacts, messages, loading } = useTextData(org.id);
  const [open, setOpen] = useState(GROUP);

  const conversations = useMemo(() => {
    const byPhone = new Map(contacts.map((c) => [c.phone, c]));
    const list = [{ id: GROUP, title: "Whole group", sub: `${contacts.length} people`, last: null }];
    for (const c of contacts) list.push({ id: c.phone, title: c.name, sub: c.full_name && c.full_name !== c.name ? c.full_name : fmtPhone(c.phone), last: null });
    for (const m of messages) {
      if (m.direction === "in" && m.phone && !byPhone.has(m.phone) && !list.some((x) => x.id === m.phone)) {
        list.push({ id: m.phone, title: fmtPhone(m.phone), sub: m.contact_name || "Not in the group", last: null, stranger: true });
      }
    }
    for (const x of list) x.last = [...messages].reverse().find((m) => inConversation(m, x.id, byPhone)) || null;
    return list.sort((a, b) => (a.id === GROUP ? -1 : b.id === GROUP ? 1 : (b.last ? +new Date(b.last.created_at) : 0) - (a.last ? +new Date(a.last.created_at) : 0)));
  }, [contacts, messages]);

  const byPhone = useMemo(() => new Map(contacts.map((c) => [c.phone, c])), [contacts]);
  const shown = messages.filter((m) => inConversation(m, open, byPhone));
  const current = conversations.find((c) => c.id === open) || conversations[0];

  return (
    <div className="space-y-5">
      <SetupCard status={status} onChange={refetchStatus} />
      <div className="grid md:grid-cols-[280px_1fr] gap-4">
        <Card className="overflow-hidden">
          <AddPerson org={org} />
          <div className="max-h-[70vh] overflow-y-auto divide-y border-t">
            {conversations.map((c) => (
              <button key={c.id} onClick={() => setOpen(c.id)} className={`w-full text-left px-3 py-2.5 hover:bg-brand/5 ${open === c.id ? "bg-brand/10" : ""}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-brand truncate flex items-center gap-1">{c.id === GROUP && <Users className="w-4 h-4" />}{c.title}</span>
                  {c.last && <span className="text-[11px] text-gray-400 shrink-0">{when(c.last.created_at)}</span>}
                </div>
                <div className="text-xs text-gray-500 truncate">{c.last ? c.last.body : c.sub}</div>
              </button>
            ))}
          </div>
        </Card>
        <Card className="flex flex-col min-h-[60vh]">
          <CardHeader className="py-3 border-b">
            <CardTitle className="text-brand text-base flex items-center justify-between gap-2 flex-wrap">
              <span>{current?.title}{current?.id !== GROUP && <span className="text-sm font-normal text-gray-500 ml-2">{fmtPhone(current?.id)}</span>}</span>
              {current?.id === GROUP && <SendListButton org={org} disabled={!status?.has_key || !contacts.length} />}
            </CardTitle>
          </CardHeader>
          <Thread messages={shown} loading={loading} group={open === GROUP} />
          <Composer key={open} org={org} to={open} disabled={!status?.has_key} count={open === GROUP ? contacts.length : 1} />
        </Card>
      </div>
    </div>
  );
}

function inConversation(m, id, byPhone) {
  if (id === GROUP) return m.to_group || (m.direction === "in" && byPhone.has(m.phone));
  return m.phone === id && (m.direction === "in" || !m.to_group);
}

function Thread({ messages, loading, group }) {
  const end = useRef(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length]);
  if (loading) return <div className="flex-1 grid place-items-center"><Loader2 className="w-5 h-5 animate-spin text-brand" /></div>;
  if (!messages.length) return <div className="flex-1 grid place-items-center text-sm text-gray-500 p-6 text-center">No texts here yet.</div>;
  return (
    <div className="flex-1 overflow-y-auto max-h-[60vh] p-4 space-y-3 bg-canvas/40">
      {messages.map((m) => {
        const mine = m.direction === "out";
        const who = mine ? (m.sent_by === "sheet" ? "From the sheet" : m.sent_by === "auto" ? "Automatic reply" : "Sent from here") : (m.contact_name || fmtPhone(m.phone));
        return (
          <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${mine ? "bg-brand text-white" : "bg-white border"}`}>
              <div className={`text-[11px] mb-0.5 ${mine ? "text-white/70" : "text-gray-500"}`}>{who} · {when(m.created_at)}{mine && m.recipients > 1 ? ` · to ${m.recipients}` : ""}</div>
              <div className="whitespace-pre-wrap break-words">{m.body}</div>
              {m.note && <div className={`mt-1 text-[11px] ${mine ? "text-white/80" : "text-green-700"}`}>{m.note}</div>}
              {!mine && group && m.status === "passed on" && <div className="mt-1 text-[11px] text-gray-400">Passed on to the group</div>}
              {m.status === "failed" && <div className="mt-1 text-[11px] text-red-600 bg-white/90 rounded px-1">Not sent: {m.error}</div>}
            </div>
          </div>
        );
      })}
      <div ref={end} />
    </div>
  );
}

// Reads a picture for texting; big ones are shrunk to a JPG so phones accept them.
async function readPicture(file) {
  const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error("Could not read that picture")); r.readAsDataURL(file); });
  const small = file.size <= 900 * 1024 && ["image/jpeg", "image/png", "image/gif"].includes(file.type);
  if (small) return { url, type: file.type };
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("That file isn't a picture this page can read")); i.src = url; });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return { url: c.toDataURL("image/jpeg", 0.8), type: "image/jpeg" };
}

function Composer({ org, to, disabled, count }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [signAs, setSignAs] = useState(() => localStorage.getItem("texts_sign_as") || "");
  const [busy, setBusy] = useState(false);
  const [pics, setPics] = useState([]);
  const [asking, setAsking] = useState(false);
  const fileRef = useRef(null);
  const empty = !text.trim() && !pics.length;
  const addPics = async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    if (pics.length + files.length > 5) return toast.error("Up to 5 pictures at a time");
    try { const got = await Promise.all(files.map(readPicture)); setPics((p) => [...p, ...got]); } catch (err) { toast.error(err.message); }
  };
  const send = async (e) => {
    e?.preventDefault();
    if (empty || busy) return;
    if (to === "group" && !asking) return setAsking(true);
    setAsking(false);
    setBusy(true);
    try {
      localStorage.setItem("texts_sign_as", signAs);
      await texts("texts_send", { org_id: org.id, to, message: text, sign_as: signAs, ...(pics.length ? { pictures: pics.map((p) => ({ type: p.type, data: p.url.split(",")[1] })) } : {}) });
      setText(""); setPics([]);
      toast.success("Sent");
    } catch (err) { toast.error(err.message); }
    setBusy(false);
    qc.invalidateQueries({ queryKey: ["text_messages"] });
  };
  return (
    <form onSubmit={send} className="border-t p-3 space-y-2">
      <div className="flex items-center gap-2 text-xs text-gray-500">
        <span>Sign as</span>
        <Input className="h-8 w-40 text-sm" placeholder="e.g. Asher" value={signAs} onChange={(e) => setSignAs(e.target.value)} />
        <span>{signAs.trim() ? `Texts start with "${signAs.trim()}:"` : "Texts go out unsigned"}</span>
      </div>
      {pics.length > 0 && (
        <div className="flex gap-2 flex-wrap">
          {pics.map((p, i) => (
            <div key={i} className="relative">
              <img src={p.url} alt={`Picture ${i + 1}`} className="h-20 rounded border bg-white" />
              <button type="button" aria-label={`Remove picture ${i + 1}`} disabled={busy} onClick={() => setPics(pics.filter((_, j) => j !== i))} className="absolute -top-1.5 -right-1.5 bg-white border rounded-full p-0.5"><X className="w-3 h-3" /></button>
            </div>
          ))}
        </div>
      )}
      {asking && (
        <div className="flex items-center gap-2 flex-wrap rounded-md border bg-amber-50 p-2 text-sm">
          <span className="flex-1">Send this to all {count} people in the group?</span>
          <Button type="button" size="sm" variant="outline" onClick={() => setAsking(false)}>Cancel</Button>
          <Button type="button" size="sm" className="bg-brand hover:bg-brand/90" onClick={() => send()}>Yes, send to the group</Button>
        </div>
      )}
      <div className="flex gap-2 items-end">
        <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" aria-label="Pictures to send" onChange={addPics} />
        <Button type="button" variant="outline" title="Add a picture" aria-label="Add a picture" disabled={disabled || busy || asking} onClick={() => fileRef.current?.click()}><ImagePlus className="w-4 h-4" /></Button>
        <textarea className="flex-1 rounded-md border border-input p-2 text-sm" rows={2} placeholder={disabled ? "Add the Connext API key in Settings first" : to === "group" ? "Text the whole group" : "Text just this person"} value={text} disabled={disabled || busy || asking}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) send(e); }} />
        <Button type="submit" className="bg-brand hover:bg-brand/90" aria-label="Send" disabled={disabled || busy || asking || empty}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}</Button>
      </div>
    </form>
  );
}

function SendListButton({ org, disabled }) {
  const qc = useQueryClient();
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const look = async () => {
    try {
      const r = await texts("texts_preview_list", { org_id: org.id });
      if (!r.text) return toast.error("The sheet hasn't sent its list yet.");
      setPreview(r);
    } catch (e) { toast.error(e.message); }
  };
  const send = async () => {
    setBusy(true);
    try { const r = await texts("texts_send_list", { org_id: org.id }); toast.success(`Sent to ${r.sent} people`); setPreview(null); } catch (e) { toast.error(e.message); }
    setBusy(false);
    qc.invalidateQueries({ queryKey: ["text_messages"] });
  };
  return (
    <>
      <Button size="sm" variant="outline" onClick={look} disabled={disabled}>Send the list to the group</Button>
      {preview && (
        <div className="fixed inset-0 z-50 bg-black/40 grid place-items-center p-4" onClick={() => !busy && setPreview(null)}>
          <div className="bg-white rounded-xl max-w-lg w-full p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-brand">Send this list to the whole group?</h3>
            <p className="text-xs text-gray-500">It goes out as {preview.parts} text{preview.parts > 1 ? "s" : ""} to each person.</p>
            <pre className="text-xs whitespace-pre-wrap bg-canvas/50 border rounded p-3 max-h-[50vh] overflow-y-auto font-sans">{preview.text}</pre>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPreview(null)} disabled={busy}>Cancel</Button>
              <Button className="bg-brand hover:bg-brand/90" onClick={send} disabled={busy}>{busy && <Loader2 className="w-4 h-4 animate-spin mr-1" />}Send to the group</Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function SetupCard({ status, onChange }) {
  const { org } = useOrg();
  const [busy, setBusy] = useState("");
  const [sheetKey, setSheetKey] = useState("");
  if (!status) return null;
  const ready = status.has_key && status.receiving && status.sheet_synced_at;
  const run = async (what, fn) => { setBusy(what); try { await fn(); onChange(); } catch (e) { toast.error(e.message); } setBusy(""); };
  const connect = () => run("connect", async () => { await texts("texts_connect", { org_id: org.id }); toast.success("Incoming texts now come here"); });
  const newKey = () => run("key", async () => {
    if (status.sheet_key && !window.confirm("Make a new sheet key? The old one stops working, so paste the new one into the sheet's script.")) return;
    const r = await texts("texts_sheet_key", { org_id: org.id }); setSheetKey(r.key);
  });
  const Ok = ({ ok, children }) => <p className={`text-sm flex items-center gap-1.5 ${ok ? "text-green-700" : "text-amber-700"}`}>{ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <XCircle className="w-4 h-4 shrink-0" />}{children}</p>;
  return (
    <Card>
      <CardHeader className="py-3"><CardTitle className="text-brand text-lg">Texts</CardTitle></CardHeader>
      <CardContent className={`space-y-2 ${ready ? "" : "pb-5"}`}>
        <Ok ok={status.has_key}>{status.has_key ? "Connext API key saved" : <>Add your Connext API key in <Link className="underline" to="/admin/settings">Settings</Link> (Donors Fund and text alerts)</>}</Ok>
        <div className="flex items-center gap-3 flex-wrap">
          <Ok ok={status.receiving}>{status.receiving ? "Incoming texts come here and go on to the group" : "Incoming texts aren't coming here yet"}</Ok>
          {status.has_key && <Button size="sm" variant="outline" onClick={connect} disabled={!!busy}>{busy === "connect" && <Loader2 className="w-4 h-4 animate-spin mr-1" />}{status.receiving ? "Hook up again" : "Start receiving texts"}</Button>}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Ok ok={!!status.sheet_synced_at}>{status.sheet_synced_at ? `Call list sheet last checked in ${when(status.sheet_synced_at)} · ${status.contacts} people in the group${status.pending_sheet_updates ? ` · ${status.pending_sheet_updates} update${status.pending_sheet_updates > 1 ? "s" : ""} waiting for the sheet` : ""}` : "The call list sheet isn't hooked up yet"}</Ok>
          <Button size="sm" variant="outline" onClick={newKey} disabled={!!busy}>{busy === "key" && <Loader2 className="w-4 h-4 animate-spin mr-1" />}{status.sheet_key ? "New sheet key" : "Make a sheet key"}</Button>
        </div>
        {sheetKey && (
          <div className="border rounded-md p-3 bg-amber-50 text-sm space-y-2">
            <p>Paste this key into the sheet's script as <strong>SITE_KEY</strong> (Project Settings, Script properties). It's shown only once.</p>
            <div className="flex gap-2"><Input readOnly value={sheetKey} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
              <Button size="sm" variant="outline" onClick={() => { navigator.clipboard.writeText(sheetKey); toast.success("Copied"); }}><Copy className="w-4 h-4" /></Button></div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AddPerson({ org }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [p, setP] = useState({ name: "", phone: "" });
  const [busy, setBusy] = useState(false);
  const add = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await texts("texts_add_contact", { org_id: org.id, name: p.name, phone: p.phone });
      toast.success(`${p.name.trim()} is in the group. The sheet's Callers tab gets them within a minute.`);
      setP({ name: "", phone: "" }); setOpen(false);
      qc.invalidateQueries({ queryKey: ["text_contacts"] }); qc.invalidateQueries({ queryKey: ["texts_status"] });
    } catch (err) { toast.error(err.message); }
    setBusy(false);
  };
  if (!open) return <button onClick={() => setOpen(true)} className="w-full text-left px-3 py-2 text-sm text-brand hover:bg-brand/5 flex items-center gap-1"><UserPlus className="w-4 h-4" />Add person to the group</button>;
  return (
    <form onSubmit={add} className="p-3 space-y-2">
      <Input placeholder="Name" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} autoFocus />
      <Input placeholder="Cell phone" inputMode="tel" value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" className="bg-brand hover:bg-brand/90" disabled={busy || !p.name.trim() || !p.phone.trim()}>{busy && <Loader2 className="w-4 h-4 animate-spin mr-1" />}Add</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <p className="text-[11px] text-gray-500">Anyone in the group can also text: add Moshe Katz 732-555-1234</p>
    </form>
  );
}
