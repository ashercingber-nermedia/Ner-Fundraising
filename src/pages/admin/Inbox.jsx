import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Inbox as InboxIcon, Loader2, Plus, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOrg, useCampaigns } from "@/lib/org";
import { money, supabase } from "@/lib/supabase";

// Gift inbox (upgraded sites): OJC, Donors Fund and Zelle emails forwarded to <slug>@gifts.nermediagroup.com
// show up here as gifts to add with one tap, after a look for a gift that's already recorded.
const SOURCE = { ojc: "OJC", donors_fund: "Donors Fund", zelle: "Zelle", other: "Other email" };
const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const first = (s) => (s || "").toLowerCase().replace(/[^a-z ]/g, "").split(" ").filter(Boolean);

export default function Inbox() {
  const { org } = useOrg();
  const { campaigns: all, defaultCampaign } = useCampaigns();
  const archived = org.archive?.campaigns || [];
  const campaigns = all.filter((c) => !archived.includes(c.id));
  const qc = useQueryClient();
  const [view, setView] = useState("new");
  const address = `${org.slug}@gifts.nermediagroup.com`;

  const { data: items = [], isLoading } = useQuery({
    queryKey: ["gift_inbox", org.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("gift_inbox").select("*").eq("org_id", org.id).order("received_at", { ascending: false }).limit(300);
      if (error) throw error;
      return data;
    },
    refetchInterval: 30000,
  });
  const oldest = items.filter((i) => i.status === "new").at(-1)?.received_at;
  const { data: recent = [] } = useQuery({
    queryKey: ["donations", org.id, "inbox-recent", oldest],
    enabled: !!oldest,
    queryFn: async () => {
      const since = new Date(new Date(oldest).getTime() - 7 * 864e5).toISOString();
      const { data } = await supabase.from("donations").select("id, amount, donor_name, display_name, created_at, status")
        .eq("org_id", org.id).in("status", ["completed", "pledged"]).gte("created_at", since).limit(2000);
      return data || [];
    },
  });
  // A gift already on the site with the same amount within 5 days, and the same name when both have one.
  const dupeOf = (i) => {
    if (!i.amount) return null;
    const n = first(i.donor_name);
    return recent.find((d) => Number(d.amount) === Number(i.amount) && Math.abs(new Date(d.created_at) - new Date(i.received_at)) < 5 * 864e5
      && (!n.length || first(d.donor_name || d.display_name).some((w) => n.includes(w))));
  };

  const shown = items.filter((i) => i.status === view);
  const counts = useMemo(() => Object.fromEntries(["new", "added", "ignored"].map((s) => [s, items.filter((i) => i.status === s).length])), [items]);
  const refresh = () => ["gift_inbox", "donations", "feed", "donation_changes"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  const copy = async () => { try { await navigator.clipboard.writeText(address); toast.success("Copied"); } catch { toast.error(address); } };

  return (
    <div className="space-y-4 max-w-4xl">
      <div>
        <h2 className="text-xl font-semibold text-brand flex items-center gap-2"><InboxIcon className="w-5 h-5" />Gift inbox</h2>
        <p className="text-sm text-gray-600 mt-1">Forward your OJC, Donors Fund and Zelle emails to this address, and each gift shows up here to add with one tap.</p>
        <div className="mt-2 flex items-center gap-2 flex-wrap">
          <code className="px-3 py-2 rounded-md bg-white border text-brand font-medium break-all">{address}</code>
          <Button variant="outline" size="sm" onClick={copy}><Copy className="w-4 h-4 mr-1" />Copy</Button>
        </div>
        <details className="mt-2 text-sm text-gray-600">
          <summary className="cursor-pointer text-brand">How to forward them automatically from Gmail</summary>
          <ol className="list-decimal ml-5 mt-2 space-y-1">
            <li>In Gmail, open Settings, then Forwarding and POP/IMAP, and add this address.</li>
            <li>Gmail sends a confirmation code to this address. It shows below in a minute; type it into Gmail.</li>
            <li>Make a filter for <b>from:(ojcfund.org OR thedonorsfund.org) OR subject:Zelle</b> and choose Forward it to this address.</li>
          </ol>
          <p className="mt-1">Gifts are never added by themselves. Each one waits here until you add or ignore it.</p>
        </details>
      </div>

      <div className="flex gap-1 flex-wrap">
        {[["new", "To add"], ["added", "Added"], ["ignored", "Ignored"]].map(([k, label]) => (
          <button key={k} onClick={() => setView(k)}
            className={`px-3 py-1.5 rounded-md text-sm font-medium ${view === k ? "bg-brand text-white" : "text-brand hover:bg-brand/10"}`}>
            {label}{counts[k] ? ` (${counts[k]})` : ""}
          </button>
        ))}
      </div>

      {isLoading ? <Loader2 className="w-6 h-6 animate-spin mx-auto mt-6 text-brand" />
        : !shown.length ? <p className="text-gray-500 text-sm py-6 text-center">{view === "new" ? "Nothing waiting. New gift emails show up here." : "None yet."}</p>
        : <div className="space-y-3">{shown.map((i) => <Item key={i.id} i={i} campaigns={campaigns} start={defaultCampaign?.id} dupe={view === "new" ? dupeOf(i) : null} done={refresh} />)}</div>}
    </div>
  );
}

function Item({ i, campaigns: live, start, dupe, done }) {
  const [name, setName] = useState(i.donor_name || "");
  const [amount, setAmount] = useState(i.amount ? String(i.amount) : "");
  const [note, setNote] = useState(i.memo || "");
  const [camp, setCamp] = useState((live.find((c) => c.id === start) || live.find((c) => c.is_default) || live[0])?.id || "");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(i.source === "other");

  const add = async () => {
    const amt = Number(String(amount).replace(/[$,]/g, ""));
    if (!(amt > 0)) return toast.error("Enter the amount");
    setBusy(true);
    const { error } = await supabase.rpc("add_inbox_gift", { p_id: i.id, p_campaign: camp || null, p_name: name, p_amount: amt, p_note: note || null });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(`Added ${money(amt, 2)}${name ? ` from ${name}` : ""}`);
    done();
  };
  const setStatus = async (s) => {
    setBusy(true);
    const { error } = await supabase.rpc("set_inbox_status", { p_id: i.id, p_status: s });
    setBusy(false);
    if (error) return toast.error(error.message);
    done();
  };

  return (
    <div className="bg-white rounded-lg border p-4 space-y-3">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-gold">{SOURCE[i.source]} · {when(i.received_at)}</p>
          <p className="font-medium text-brand break-words">{i.subject || "(no subject)"}</p>
          <p className="text-xs text-gray-500 break-all">From {i.from_addr}{i.reference ? ` · ref ${i.reference}` : ""}</p>
        </div>
        {i.status === "added" && <span className="text-sm text-green-700 font-medium">Added</span>}
      </div>

      {i.code && <p className="text-brand">Gmail confirmation code: <b className="text-lg tracking-wider select-all">{i.code}</b></p>}

      {i.status === "new" && (<>
        {dupe && <p className="text-sm text-amber-800 bg-amber-50 rounded-md px-3 py-2">
          This may already be recorded: {money(dupe.amount, 2)} from {dupe.donor_name || dupe.display_name || "a donor"} on {when(dupe.created_at)}. Ignore it if it's the same gift.
        </p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="text-sm">Donor name<Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Leave empty if unknown" /></label>
          <label className="text-sm">Amount<Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></label>
          <label className="text-sm">Campaign
            <select value={camp} onChange={(e) => setCamp(e.target.value)} className="w-full h-10 rounded-md border px-2 bg-white">
              {live.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="text-sm">Note<Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></label>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button disabled={busy} onClick={add} className="bg-brand text-white">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Plus className="w-4 h-4 mr-1" />Add gift</>}</Button>
          <Button disabled={busy} variant="outline" onClick={() => setStatus("ignored")}><X className="w-4 h-4 mr-1" />Ignore</Button>
        </div>
      </>)}
      {i.status === "ignored" && <Button disabled={busy} variant="outline" size="sm" onClick={() => setStatus("new")}><RotateCcw className="w-4 h-4 mr-1" />Move back to To add</Button>}

      <button onClick={() => setOpen(!open)} className="text-xs text-brand underline">{open ? "Hide the email" : "Show the email"}</button>
      {open && <pre className="text-xs whitespace-pre-wrap break-words bg-gray-50 rounded-md p-3 max-h-80 overflow-auto">{i.body || "(empty)"}</pre>}
    </div>
  );
}
