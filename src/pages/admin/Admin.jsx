import { useMemo, useRef, useState } from "react";
import { Link, NavLink, Navigate, Outlet } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Eye, EyeOff, Link2, Loader2, Mail, MailCheck, CopyX, Lock, Monitor, Pencil, Split, Tablet, Trash2, Upload, XCircle } from "lucide-react";
import { isUpgraded } from "@/components/Upgrade";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useOrg, useCampaigns, Spinner } from "@/lib/org";
import { paymentsReady } from "@/pages/admin/Setup";
import { api, money, supabase } from "@/lib/supabase";
import { levelsOf, sponsorLabel } from "@/lib/sponsor";
import { useTeams } from "@/pages/admin/Teams";

export const selectCls = "h-10 rounded-md border border-input bg-white px-3 text-sm";

export function AdminLayout() {
  const { org, session, isAdmin, authChecked, signOut } = useOrg();
  if (session === undefined || !authChecked) return <Spinner />;
  if (!session || !isAdmin) return <Navigate to="/login" replace />;
  const tab = ({ isActive }) => `px-3 py-2 rounded-md text-sm font-medium ${isActive ? "bg-brand text-white" : "text-brand hover:bg-brand/10"}`;
  return (
    <div className="min-h-screen bg-canvas">
      <div className="bg-white border-b border-brand/10">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
          <h1 className="text-lg font-semibold text-brand">{org.name}</h1>
          <nav className="flex gap-1 flex-wrap">
            <NavLink to="/admin/setup" className={tab}>Setup</NavLink>
            <NavLink to="/admin" end className={tab}>Dashboard</NavLink>
            <NavLink to="/admin/donations" className={tab}>Donations</NavLink>
            <NavLink to="/admin/activity" className={tab}>Activity</NavLink>
            <NavLink to="/admin/campaigns" className={tab}>Campaigns</NavLink>
            <NavLink to="/admin/teams" className={tab}>Teams</NavLink>
            <NavLink to="/admin/members" className={tab}>Members</NavLink>
            <NavLink to="/admin/inbox" className={tab}>Gift inbox{!isUpgraded(org) && <Lock className="w-3 h-3 inline ml-1 -mt-0.5 opacity-60" />}</NavLink>
            <NavLink to="/admin/texts" className={tab}>Texts{!isUpgraded(org) && <Lock className="w-3 h-3 inline ml-1 -mt-0.5 opacity-60" />}</NavLink>
            <NavLink to="/admin/poster" className={tab}>Poster{!isUpgraded(org) && <Lock className="w-3 h-3 inline ml-1 -mt-0.5 opacity-60" />}</NavLink>
            <NavLink to="/admin/settings" className={tab}>Settings</NavLink>
            <a href="/screen" target="_blank" rel="noopener" className="px-3 py-2 rounded-md text-sm font-medium text-brand hover:bg-brand/10 inline-flex items-center gap-1"><Monitor className="w-4 h-4" />Projector</a>
            <button onClick={signOut} className="px-3 py-2 text-sm text-brand/60 hover:text-brand">Sign out</button>
          </nav>
        </div>
      </div>
      <div className="max-w-7xl mx-auto p-4 md:p-6"><Outlet /></div>
    </div>
  );
}

export function useDonations() {
  const { org } = useOrg();
  return useQuery({
    queryKey: ["donations", org.id],
    queryFn: async () => {
      const all = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("donations").select("*").eq("org_id", org.id).order("created_at", { ascending: false }).range(from, from + 999);
        if (error) throw error;
        all.push(...data);
        if (data.length < 1000) break;
      }
      return all;
    },
  });
}

// Same rule the public pages use: pledge renewals are already inside the pledge total; membership renewals are new money.
// Pledged gifts (promised, money not in yet) count too, unless hidden.
export const isPledged = (d) => d.status === "pledged";
const counts = (d) => (d.status === "completed" || isPledged(d)) && ((d.show_on_projector && !d.is_recurring_renewal) || (d.is_recurring_renewal && d.kind === "membership"));
export const pledgedFor = (campaign, donations) =>
  donations.filter((d) => isPledged(d) && d.show_on_projector && (campaign.counts_all_campaigns || d.campaign_id === campaign.id)).reduce((n, d) => n + Number(d.amount), 0);
export const raisedFor = (campaign, donations) =>
  donations.filter((d) => counts(d) && (campaign.counts_all_campaigns || d.campaign_id === campaign.id)).reduce((n, d) => n + Number(d.amount), 0);

const typeName = { regular: "Regular", spin_raffle: "Spin raffle", membership: "Membership" };

// ───────────── Dashboard ─────────────
export function Dashboard() {
  const { org } = useOrg();
  const { campaigns } = useCampaigns();
  const { data: donations = [] } = useDonations();
  const { data: teams = [] } = useTeams();
  const qc = useQueryClient();
  const blank = { pledged: false, campaign_id: "", team_id: "", donor_name: "", display_name: "", phone: "", email: "", amount: "", months: "", is_anonymous: false, parnas_type: "none", parnas_sponsor: "", parnas_message: "" };
  const [f, setF] = useState(blank);
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const cashCampaigns = campaigns.filter((c) => c.type === "regular");
  const formCampaign = cashCampaigns.find((c) => c.id === f.campaign_id) || cashCampaigns.find((c) => c.is_default) || cashCampaigns[0];
  const levels = levelsOf(formCampaign);
  const formTeams = teams.filter((t) => t.is_active && (!t.campaign_id || t.campaign_id === formCampaign?.id));

  const recordCash = async (e) => {
    e.preventDefault();
    const amount = parseFloat(f.amount), months = parseInt(f.months) || 0;
    const campaign_id = f.campaign_id || cashCampaigns.find((c) => c.is_default)?.id || cashCampaigns[0]?.id;
    if (!(amount > 0) || !campaign_id) return toast.error("Enter an amount and pick a campaign.");
    setSaving(true);
    const { data, error } = await supabase.from("donations").insert({
      org_id: org.id, campaign_id, donor_name: f.donor_name, display_name: f.is_anonymous ? "Anonymous" : f.display_name || f.donor_name,
      phone: f.phone, email: f.email, is_anonymous: f.is_anonymous,
      amount: months > 1 ? amount * months : amount, kind: months > 1 ? "pledge" : "one_time",
      is_recurring: months > 1, recurring_interval: months > 1 ? "month" : null, recurring_count: months > 1 ? months : null,
      parnas_type: f.parnas_type, parnas_sponsor: f.parnas_type !== "none" ? f.parnas_sponsor : "", parnas_message: f.parnas_type !== "none" ? f.parnas_message : "",
      team_id: f.team_id || null,
      donation_type: "cash", donation_source: "cash", status: f.pledged ? "pledged" : "completed",
    }).select().single();
    setSaving(false);
    if (error) return toast.error(error.message);
    toast.success(f.pledged ? "Pledge recorded" : "Cash donation recorded");
    if (data.email && !f.pledged) api("send_receipt", { donation_id: data.id }).then(() => toast.success("Receipt emailed")).catch((err) => toast.error("Receipt not sent: " + err.message));
    setF(blank);
    qc.invalidateQueries({ queryKey: ["donations"] });
    qc.invalidateQueries({ queryKey: ["feed"] });
  };

  const needsSetup = !org.logo_url || !paymentsReady(org);
  return (
    <div className="space-y-6">
      {needsSetup && (
        <Link to="/admin/setup" className="block rounded-xl border-2 border-gold bg-white px-4 py-2 text-sm text-brand hover:bg-gold/10">
          <strong>Finish setting up your site.</strong> {paymentsReady(org) ? "Add your logo and photos." : "Connect card payments so your site can take donations."} →
        </Link>
      )}
      {/* Recording a donation comes first; totals sit beside it, open pledges at the bottom. */}
      <div className="grid gap-4 items-start md:grid-cols-[minmax(0,1fr)_260px] md:grid-rows-[auto_1fr]">
        <Card className="md:col-start-1 md:row-start-1">
          <CardHeader><CardTitle className="text-brand text-lg">Record a cash or check donation</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={recordCash} className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
              <div><Label>Campaign</Label>
                <select className={selectCls + " w-full"} value={f.campaign_id} onChange={(e) => set("campaign_id", e.target.value)}>
                  <option value="">Home page campaign</option>
                  {cashCampaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></div>
              <div><Label>Donor name</Label><Input required value={f.donor_name} onChange={(e) => set("donor_name", e.target.value)} /></div>
              <div><Label>Name to show (optional)</Label><Input value={f.display_name} onChange={(e) => set("display_name", e.target.value)} /></div>
              <div><Label>Amount {parseInt(f.months) > 1 ? "per month" : ""}</Label><Input required type="number" min="1" step="0.01" value={f.amount} onChange={(e) => set("amount", e.target.value)} /></div>
              <div><Label>Phone</Label><Input value={f.phone} onChange={(e) => set("phone", e.target.value)} /></div>
              <div><Label>Email (gets a receipt)</Label><Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></div>
              <div><Label>Months (blank = one time)</Label><Input type="number" min="2" value={f.months} onChange={(e) => set("months", e.target.value)} /></div>
              <div><Label>Sponsorship</Label>
                <select className={selectCls + " w-full"} value={f.parnas_type} onChange={(e) => {
                  const l = levels.find((x) => x.key === e.target.value);
                  setF((x) => ({ ...x, parnas_type: e.target.value, ...(l ? { amount: String(l.amount), months: "" } : {}) }));
                }}>
                  <option value="none">None</option>
                  {levels.map((l) => <option key={l.key} value={l.key}>{l.label} ({money(l.amount)})</option>)}
                </select></div>
              {formTeams.length > 0 && <div><Label>Team</Label>
                <select className={selectCls + " w-full"} value={f.team_id} onChange={(e) => set("team_id", e.target.value)}>
                  <option value="">No team</option>
                  {formTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select></div>}
              {f.parnas_type !== "none" && <>
                <div className="sm:col-span-2"><Label>Sponsored by</Label><Input value={f.parnas_sponsor} onChange={(e) => set("parnas_sponsor", e.target.value)} /></div>
                <div className="sm:col-span-2"><Label>Dedication message</Label><Input value={f.parnas_message} onChange={(e) => set("parnas_message", e.target.value)} /></div>
              </>}
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_anonymous} onChange={(e) => set("is_anonymous", e.target.checked)} />Anonymous</label>
              <label className="flex items-center gap-2 text-sm" title="Promised but the money isn't in yet. It counts on the site; no receipt goes out until you mark money in."><input type="checkbox" checked={f.pledged} onChange={(e) => set("pledged", e.target.checked)} />Pledge, money not in yet</label>
              <Button type="submit" disabled={saving} className="bg-brand hover:bg-brand/90">{saving ? "Saving..." : f.pledged ? "Record pledge" : "Record donation"}</Button>
            </form>
            <p className="text-xs text-brand/50 mt-3">Card and Donors Fund payments: use the “Card reader” link in a campaign’s box. Membership payments by cash: use the Members tab.</p>
          </CardContent>
        </Card>
        <div className="space-y-2 md:col-start-2 md:row-start-1 md:row-span-2">
          {campaigns.map((c) => {
            const raised = raisedFor(c, donations), goal = Number(c.goal_amount), pledged = pledgedFor(c, donations);
            return (
              <Card key={c.id} className={c.is_active ? "" : "opacity-50"}>
                <CardContent className="p-3 space-y-1">
                  <p className="text-sm font-semibold text-brand leading-snug">{c.name}</p>
                  <p className="text-xs text-brand/60">{typeName[c.type]}{c.is_default ? " · home page" : ""}</p>
                  <p className="text-lg text-brand">{money(raised)} <span className="text-xs text-brand/50">{goal > 0 ? `of ${money(goal)}` : ""}</span></p>
                  {goal > 0 && <div className="h-1.5 bg-brand/10 rounded-full overflow-hidden"><div className="h-full bg-gold" style={{ width: `${Math.min((raised / goal) * 100, 100)}%` }} /></div>}
                  {pledged > 0 && <Link to="/admin/donations?status=pledged" className="block text-xs text-amber-700 underline">{money(pledged)} of it pledged, not in yet</Link>}
                  <div className="flex gap-x-3 gap-y-1 pt-1 flex-wrap text-xs font-medium text-brand">
                    <Link to={`/c/${c.slug}`} target="_blank" className="inline-flex items-center gap-1 py-1 hover:underline"><Monitor className="w-3.5 h-3.5" />Screen</Link>
                    <Link to={`/kiosk?c=${c.slug}`} target="_blank" className="inline-flex items-center gap-1 py-1 hover:underline"><Tablet className="w-3.5 h-3.5" />Card reader</Link>
                    <Link to={`/c/${c.slug}/donate`} target="_blank" className="py-1 hover:underline">Donate page</Link>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
        {paymentsReady(org) && cashCampaigns.length > 0 && <MonthlyCard campaigns={cashCampaigns} supportId={org.archive?.support} />}
      </div>

      {(() => {
        const open = donations.filter(isPledged);
        if (!open.length) return null;
        return (
          <Link to="/admin/donations?status=pledged" className="block rounded-xl border border-amber-300 bg-amber-50 p-4 text-brand hover:bg-amber-100">
            <strong>{open.length} open pledge{open.length === 1 ? "" : "s"}, {money(open.reduce((n, d) => n + Number(d.amount), 0))} not in yet.</strong> See who still owes and mark money in →
          </Link>
        );
      })()}
    </div>
  );
}

// Monthly card gift, set up by an admin only. The public donation pages are not affected.
function MonthlyCard({ campaigns, supportId }) {
  const blank = { campaign_id: "", donor_name: "", email: "", phone: "", amount: "", months: "12", first_charge: "" };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const fallback = campaigns.find((c) => c.id === supportId) || campaigns.find((c) => c.is_default) || campaigns[0];
  const today = new Date().toLocaleDateString("en-CA");

  const go = async (e) => {
    e.preventDefault();
    const copy = e.nativeEvent.submitter?.value === "copy";
    const tab = copy ? null : window.open("", "_blank"); // opened right away so it isn't blocked as a pop-up
    setBusy(true);
    try {
      const c = campaigns.find((x) => x.id === f.campaign_id) || fallback;
      const later = f.first_charge > today;
      const back = `${window.location.origin}/thank-you?c=${c?.slug}`;
      let url;
      if (later) ({ url } = await api("monthly_link", { ...f, campaign_id: c?.id, success_url: back }, "monthly-card"));
      else {
        // Starting today is the same as a monthly gift on the donate page.
        const d = await api("start_donation", { campaign_id: c?.id, donor_name: f.donor_name, email: f.email, phone: f.phone, amount: f.amount, frequency: "month", count: f.months });
        ({ url } = await api("pay", { donation_id: d.donation_id, method: "card", success_url: back, cancel_url: `${window.location.origin}/` }));
      }
      if (copy) {
        await navigator.clipboard.writeText(url).then(() => toast.success("Link copied. It works for 24 hours."), () => window.prompt("Copy this link (works for 24 hours):", url));
      } else if (tab) tab.location.href = url;
      else window.location.href = url;
      setF(blank);
    } catch (err) { tab?.close(); toast.error(err.message); }
    setBusy(false);
  };

  return (
    <Card className="md:col-start-1 md:row-start-2">
      <CardHeader><CardTitle className="text-brand text-lg">Set up a monthly card donation</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={go} className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
          <div><Label>Campaign</Label>
            <select className={selectCls + " w-full"} value={f.campaign_id} onChange={(e) => set("campaign_id", e.target.value)}>
              <option value="">{fallback?.name}</option>
              {campaigns.filter((c) => c.id !== fallback?.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
          <div><Label>Donor name</Label><Input required value={f.donor_name} onChange={(e) => set("donor_name", e.target.value)} /></div>
          <div><Label>Amount per month</Label><Input required type="number" min="1" step="0.01" value={f.amount} onChange={(e) => set("amount", e.target.value)} /></div>
          <div><Label>How many months</Label><Input required type="number" min="2" max="120" value={f.months} onChange={(e) => set("months", e.target.value)} /></div>
          <div><Label>First charge date (blank = today)</Label><Input type="date" min={today} value={f.first_charge} onChange={(e) => set("first_charge", e.target.value)} /></div>
          <div><Label>Email (gets receipts)</Label><Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></div>
          <div><Label>Phone</Label><Input value={f.phone} onChange={(e) => set("phone", e.target.value)} /></div>
          <div className="flex gap-2 flex-wrap">
            <Button type="submit" value="now" disabled={busy} className="bg-brand hover:bg-brand/90">{busy ? "Working..." : "Enter card"}</Button>
            <Button type="submit" value="copy" variant="outline" disabled={busy}>Copy link</Button>
          </div>
        </form>
        <p className="text-xs text-brand/50 mt-3">Charges repeat on the same day each month. With a later date, the card is saved now and nothing is charged until then.</p>
      </CardContent>
    </Card>
  );
}

// ───────────── CSV helpers (export + bringing donations over from the old Base44 app) ─────────────
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((c) => c !== "")) rows.push(row); row = []; }
    else cell += ch;
  }
  row.push(cell); if (row.some((c) => c !== "")) rows.push(row);
  const head = (rows.shift() || []).map((h) => h.trim().replace(/^﻿/, ""));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}
// Cells starting with = + - @ would run as formulas in Excel; a leading apostrophe makes them plain text.
const csvCell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function downloadCsv(name, rows) {
  if (!rows.length) return;
  const head = Object.keys(rows[0]);
  const text = [head.join(","), ...rows.map((r) => head.map((h) => csvCell(r[h])).join(","))].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv" }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
const truthy = (v) => /^(true|1|yes)$/i.test(String(v).trim());

// ───────────── Donations ─────────────
// Columns that can be sorted by clicking their heading, and the direction the first click gives.
const sortCols = { Date: "desc", Donor: "asc", Amount: "desc" };
const byNewest = (a, b) => new Date(b.created_at) - new Date(a.created_at);
function sortDonations(list, { col, dir }) {
  const s = dir === "asc" ? 1 : -1;
  const name = (d) => (d.donor_name || "").trim();
  return [...list].sort((a, b) => {
    if (col === "Date") return s * -byNewest(a, b);
    if (col === "Amount") return s * (Number(a.amount) - Number(b.amount)) || byNewest(a, b);
    if (!name(a) || !name(b)) return (name(a) ? 0 : 1) - (name(b) ? 0 : 1) || byNewest(a, b); // no name: always last
    return s * name(a).localeCompare(name(b), "en", { sensitivity: "base" }) || byNewest(a, b);
  });
}
export function Donations() {
  const { org } = useOrg();
  const { campaigns } = useCampaigns();
  const { data: donations = [], isLoading } = useDonations();
  const qc = useQueryClient();
  const [campaignId, setCampaignId] = useState("");
  const [status, setStatus] = useState(() => new URLSearchParams(window.location.search).get("status") || "completed");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState({ col: "Date", dir: "desc" });
  const sortBy = (col) => setSort((x) => ({ col, dir: x.col === col ? (x.dir === "asc" ? "desc" : "asc") : sortCols[col] }));
  const [busyId, setBusyId] = useState(null);
  const [edit, setEdit] = useState(null);
  // A card or fund charge sits behind this gift, so editing the amount here can't change what was charged.
  const charged = (d) => !!(d.stripe_payment_intent_id || d.stripe_checkout_session_id || d.stripe_subscription_id) || ["credit_card", "ojc_donors_fund", "matbia", "ojc"].includes(d.donation_source);
  const startEdit = (d) => setEdit({ id: d.id, donor: d.donor_name || "", name: d.display_name && d.display_name !== "Anonymous" && d.display_name !== d.donor_name ? d.display_name : "",
    amount: String(Number(d.amount)), was_amount: Number(d.amount), charged: charged(d), receipted: !!d.receipt_sent,
    anon: !!d.is_anonymous, team: d.team_id || "", campaign: d.campaign_id, was: d.campaign_id });
  const saveEdit = async () => {
    const donor = edit.donor.trim();
    const amount = Math.round(Number(String(edit.amount).replace(/[$,\s]/g, "")) * 100) / 100;
    if (!(amount > 0)) return toast.error("Enter an amount above $0");
    const changed = amount !== edit.was_amount;
    if (changed && edit.charged && !window.confirm(`Change this gift from ${money(edit.was_amount, 2)} to ${money(amount, 2)}?\n\nThis only changes what your site shows and counts. It does not charge or refund the donor, and monthly charges stay the same.`)) return;
    const { error } = await supabase.from("donations").update({
      donor_name: donor, display_name: edit.anon ? "Anonymous" : edit.name.trim() || donor, is_anonymous: edit.anon,
      team_id: edit.team || null, campaign_id: edit.campaign, ...(changed ? { amount } : {}),
    }).eq("id", edit.id);
    if (error) toast.error(error.message);
    else { toast.success(changed && edit.receipted ? "Donation updated. The receipt already sent shows the old amount, so resend it if needed." : "Donation updated"); setEdit(null); refresh(); }
  };
  const fileRef = useRef(null);
  const [importing, setImporting] = useState(false);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["donations"] }); qc.invalidateQueries({ queryKey: ["feed"] }); };
  const cName = (id) => campaigns.find((c) => c.id === id)?.name || "";
  const { data: teams = [] } = useTeams();
  const tName = (id) => teams.find((t) => t.id === id)?.name || "";

  const rows = useMemo(() => sortDonations(donations.filter((d) =>
    (!campaignId || d.campaign_id === campaignId) && (status === "all" || d.status === status) &&
    (!search || `${d.donor_name} ${d.email} ${d.phone} ${d.cardholder_name}`.toLowerCase().includes(search.toLowerCase()))), sort), [donations, campaignId, status, search, sort]);
  const total = rows.filter((d) => (d.status === "completed" || isPledged(d)) && !(d.is_recurring_renewal && d.kind !== "membership")).reduce((n, d) => n + Number(d.amount), 0);

  const patch = async (id, values) => { const { error } = await supabase.from("donations").update(values).eq("id", id); if (error) toast.error(error.message); else refresh(); };
  const remove = async (d) => {
    if (!window.confirm(`Delete the ${money(d.amount)} donation from ${d.donor_name || "this donor"}? This does not refund the card. You can undo it in Activity.`)) return;
    const { error } = await supabase.from("donations").delete().eq("id", d.id);
    if (error) toast.error(error.message); else refresh();
  };
  const markReceived = (d) => {
    if (!window.confirm(`Mark the ${money(d.amount)} pledge from ${d.donor_name || "this donor"} as money in?`)) return;
    patch(d.id, { status: "completed" });
  };
  const cancelPledge = (d) => {
    if (!window.confirm(`Cancel the ${money(d.amount)} pledge from ${d.donor_name || "this donor"}? It comes off the totals.`)) return;
    patch(d.id, { status: "cancelled" });
  };
  const [picked, setPicked] = useState([]);
  const togglePick = (d) => setPicked((x) => x.includes(d.id) ? x.filter((i) => i !== d.id) : [...x.slice(-1), d.id]);
  const handEntered = (d) => !d.stripe_payment_intent_id && !d.stripe_checkout_session_id && !d.stripe_subscription_id && !d.is_recurring_renewal && d.kind === "one_time" && (d.status === "completed" || isPledged(d));
  const merge = async () => {
    const [a, b] = picked.map((id) => donations.find((d) => d.id === id));
    if (!a || !b) return;
    const [keep, drop] = new Date(a.created_at) <= new Date(b.created_at) ? [a, b] : [b, a];
    if (!window.confirm(`Merge these into one gift of ${money(Number(keep.amount) + Number(drop.amount), 2)}?\n\nKeeps: ${keep.donor_name || "donor"}, ${money(keep.amount, 2)}\nAdds in and cancels: ${drop.donor_name || "donor"}, ${money(drop.amount, 2)}\n\nYou can undo it in Activity.`)) return;
    const { error } = await supabase.rpc("merge_donations", { p_keep: keep.id, p_drop: drop.id });
    if (error) return toast.error(error.message);
    toast.success("Merged"); setPicked([]); refresh();
  };
  const split = async (d) => {
    const v = window.prompt(`Split ${money(d.amount, 2)} from ${d.donor_name || "this donor"}. How much goes into the new gift?`);
    const amount = parseFloat(String(v || "").replace(/[$,]/g, ""));
    if (!v) return;
    if (!(amount > 0 && amount < Number(d.amount))) return toast.error(`Enter an amount under ${money(d.amount, 2)}.`);
    const { error } = await supabase.rpc("split_donation", { p_id: d.id, p_amount: amount });
    if (error) return toast.error(error.message);
    toast.success("Split. Use the pencil on the new gift to change its name, campaign or team."); refresh();
  };
  const duplicate = (d) => {
    if (!window.confirm(`Mark the ${money(d.amount, 2)} gift from ${d.donor_name || "this donor"} as a duplicate? It comes off the totals. This doesn't refund a card.`)) return;
    patch(d.id, { status: "cancelled", notes: [d.notes, "Duplicate"].filter(Boolean).join(" | ") });
  };
  const act = async (d, fn) => { setBusyId(d.id); try { await fn(); refresh(); } catch (e) { toast.error(e.message); } setBusyId(null); };
  const receipt = (d) => act(d, async () => {
    let override;
    if (!d.email) { override = window.prompt("No email on file. Send the receipt to:"); if (!override) return; await supabase.from("donations").update({ email: override }).eq("id", d.id); }
    const r = await api("send_receipt", { donation_id: d.id, override_email: override });
    toast.success(`Receipt sent to ${r.sentTo}`);
  });
  const setupLink = (d) => act(d, async () => {
    const r = await api("create_setup_link", { donation_id: d.id, send_email: !!d.email && window.confirm(`Email the setup link to ${d.email}?`), app_url: window.location.origin });
    await navigator.clipboard?.writeText(r.url).catch(() => {});
    toast.success(r.emailSent ? "Link emailed and copied" : "Link copied"); window.prompt("Setup link:", r.url);
  });
  const cancelMembership = (d) => act(d, async () => {
    if (!window.confirm("Stop this automatic billing? The donor will not be charged again.")) return;
    await api("cancel_membership", { donation_id: d.id }); toast.success("Automatic billing cancelled");
  });

  const exportCsv = () => downloadCsv(`donations_${new Date().toISOString().slice(0, 10)}.csv`, rows.map((d) => ({
    Date: new Date(d.created_at).toLocaleString("en-US"), "Donor Name": d.donor_name, "Display Name": d.display_name, "Name on Card": d.cardholder_name,
    Email: d.email, Phone: d.phone, Address: d.address, Amount: d.amount, Source: d.donation_source, Status: d.status, Type: d.kind,
    Payments: d.recurring_count || "", Every: d.recurring_interval || "", Renewal: d.is_recurring_renewal ? "Yes" : "No", Anonymous: d.is_anonymous ? "Yes" : "No",
    "Dedication Type": d.dedication_type, "Dedication Message": d.dedication_message, Campaign: cName(d.campaign_id),
    Sponsorship: d.parnas_type && d.parnas_type !== "none" ? sponsorLabel(campaigns.find((c) => c.id === d.campaign_id), d.parnas_type) : "", "Sponsored By": d.parnas_sponsor, "Sponsorship Message": d.parnas_message, Team: tName(d.team_id), "Receipt #": d.receipt_number, Notes: d.notes,
  })));

  // Import the "Donation" export from Base44. Safe to run again: rows are matched by their old id.
  const importCsv = async (file) => {
    setImporting(true);
    try {
      const list = parseCsv(await file.text());
      if (!list.length || !("amount" in list[0])) throw new Error("This doesn't look like the Donation export (no 'amount' column).");
      const main = campaigns.find((c) => c.legacy_names?.includes("Main")) || campaigns.find((c) => c.counts_all_campaigns) || campaigns[0];
      const byLegacy = (name) => campaigns.find((c) => (c.legacy_names || []).some((n) => n.toLowerCase() === String(name || "").trim().toLowerCase())) || main;
      const allow = (v, opts, d) => (opts.includes(v) ? v : d);
      const { data: teamRows } = await supabase.from("teams").select("id, legacy_id").eq("org_id", org.id).not("legacy_id", "is", null);
      const teamOf = Object.fromEntries((teamRows || []).map((t) => [t.legacy_id, t.id]));
      const mapped = list.filter((r) => parseFloat(r.amount) > 0 && r.id).map((r) => {
        const renewal = truthy(r.is_recurring_renewal);
        let months = parseInt(r.recurring_months) || null;
        const rec = truthy(r.is_recurring) && (renewal || months > 1);
        if (!rec) months = null;
        // The old site stored a split sponsorship sometimes as the monthly amount and sometimes as the total. Store the total.
        let amount = parseFloat(r.amount);
        const totals = [...levelsOf(byLegacy(r.campaign)).map((l) => Number(l.amount)), 180, 540, 1500];
        if (rec && !renewal && months > 1 && !totals.includes(amount)) {
          if (totals.includes(amount * months)) amount *= months;
          else if (totals.includes(amount / months)) amount /= months;
        }
        return {
          org_id: org.id, legacy_id: r.id, campaign_id: byLegacy(r.campaign).id,
          kind: renewal || (rec && months > 1) ? "pledge" : "one_time",
          donor_name: r.donor_name, display_name: r.display_name, email: r.email, phone: r.phone, address: r.address, cardholder_name: r.cardholder_name,
          amount, team_id: teamOf[r.team_id] || null, donation_type: allow(r.donation_type, ["cash", "credit_card"], "cash"),
          donation_source: allow(r.donation_source, ["cash", "credit_card", "ojc_donors_fund", "matbia", "ojc", "pledger", "zelle"], r.donation_type === "credit_card" ? "credit_card" : "cash"),
          is_anonymous: truthy(r.is_anonymous), dedication_type: allow(r.dedication_type, ["none", "custom", "in_honor", "in_memory"], "none"), dedication_message: r.dedication_message,
          parnas_type: /^[a-z0-9_]{1,40}$/.test(r.parnas_type || "") ? r.parnas_type : "none", parnas_message: r.parnas_message, parnas_sponsor: r.parnas_sponsor,
          is_recurring: rec, recurring_interval: rec && months ? "month" : null, recurring_count: rec ? months : null, is_recurring_renewal: renewal,
          status: allow(r.status, ["pending", "completed", "cancelled"], "pending"), show_on_projector: r.show_on_projector === "" ? true : truthy(r.show_on_projector),
          receipt_sent: r.receipt_sent === "" ? true : truthy(r.receipt_sent), // the old site already sent its receipts receipt_sent_at: r.receipt_sent_at || null, receipt_number: r.receipt_number || null, sms_sent: truthy(r.sms_sent),
          created_at: r.created_date || new Date().toISOString(),
        };
      });
      for (let i = 0; i < mapped.length; i += 200) {
        const { error } = await supabase.from("donations").upsert(mapped.slice(i, i + 200), { onConflict: "org_id,legacy_id" });
        if (error) throw error;
      }
      // Re-link renewal charges to their original pledge
      const { data: ids } = await supabase.from("donations").select("id, legacy_id").eq("org_id", org.id).not("legacy_id", "is", null);
      const map = Object.fromEntries((ids || []).map((x) => [x.legacy_id, x.id]));
      for (const r of list.filter((x) => x.original_donation_id && map[x.id] && map[x.original_donation_id])) {
        await supabase.from("donations").update({ original_donation_id: map[r.original_donation_id] }).eq("id", map[r.id]);
      }
      toast.success(`Imported ${mapped.length} donations`); refresh();
    } catch (e) { toast.error("Import failed: " + e.message); }
    setImporting(false); fileRef.current.value = "";
  };

  if (isLoading) return <Loader2 className="w-6 h-6 animate-spin mx-auto mt-10 text-brand" />;
  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap items-center">
        <select className={selectCls} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
          <option value="">All campaigns</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="completed">Received</option><option value="pledged">Pledged, not in yet</option><option value="pending">Pending</option><option value="cancelled">Cancelled</option><option value="all">All</option>
        </select>
        <Input placeholder="Search name, email, phone" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs bg-white" />
        {picked.length === 2 && <Button size="sm" onClick={merge} className="bg-brand hover:bg-brand/90">Merge the 2 picked gifts</Button>}
        {picked.length > 0 && <Button size="sm" variant="ghost" onClick={() => setPicked([])}>Clear picks</Button>}
        <span className="text-sm text-brand ml-auto">{rows.length} shown · {money(total)}</span>
        <Button variant="outline" size="sm" onClick={exportCsv}><Download className="w-4 h-4 mr-1" />Export</Button>
        <Button variant="outline" size="sm" disabled={importing} onClick={() => fileRef.current.click()}><Upload className="w-4 h-4 mr-1" />{importing ? "Importing..." : "Import from Base44"}</Button>
        <input ref={fileRef} type="file" accept=".csv" hidden onChange={(e) => e.target.files[0] && importCsv(e.target.files[0])} />
      </div>
      <div className="bg-white rounded-xl shadow overflow-x-auto">
        <table className="w-full text-sm stack-sm">
          <thead className="text-left text-brand/60 border-b"><tr>{["Date", "Donor", "Amount", "Campaign", "Paid by", "Status", ""].map((h) => {
            const on = sort.col === h, Icon = on ? (sort.dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
            return (
              <th key={h} className="p-3 font-medium" aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                {sortCols[h] ? <button type="button" title={`Sort by ${h.toLowerCase()}`} onClick={() => sortBy(h)} className={`inline-flex items-center gap-1 hover:text-brand ${on ? "text-brand font-semibold" : ""}`}>{h}<Icon className={`w-3.5 h-3.5 ${on ? "" : "opacity-50"}`} /></button> : h}
              </th>
            );
          })}</tr></thead>
          <tbody>
            {rows.slice(0, 500).map((d) => (
              <tr key={d.id} className={`border-b last:border-0 ${d.show_on_projector ? "" : "bg-gray-50 text-gray-500"}`}>
                <td className="p-3 whitespace-nowrap">{handEntered(d) && <input type="checkbox" className="mr-2 align-middle" title="Pick two hand-entered gifts to merge them" checked={picked.includes(d.id)} onChange={() => togglePick(d)} />}{new Date(d.created_at).toLocaleDateString("en-US")}<p className="text-xs text-gray-500">{new Date(d.created_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</p></td>
                <td className="p-3">
                  <p className="font-medium text-brand">{d.donor_name || "—"}{d.is_anonymous ? " (anonymous)" : ""}</p>
                  {!d.is_anonymous && d.display_name && d.display_name !== d.donor_name && <p className="text-xs text-brand/80">Shows on website as: {d.display_name}</p>}
                  {edit?.id === d.id && (
                    <div className="mt-2 p-2 rounded-lg border bg-gray-50 space-y-2 max-w-xs">
                      <label className="block text-xs text-gray-600">Donor name
                        <Input className="bg-white mt-1 h-8" value={edit.donor} onChange={(e) => setEdit({ ...edit, donor: e.target.value })} />
                      </label>
                      <label className="block text-xs text-gray-600">Amount ($)
                        <Input className="bg-white mt-1 h-8" inputMode="decimal" value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} />
                      </label>
                      <label className="block text-xs text-gray-600">Name on the website
                        <Input className="bg-white mt-1 h-8" placeholder="Same as donor name" value={edit.name} disabled={edit.anon} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                      </label>
                      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={edit.anon} onChange={(e) => setEdit({ ...edit, anon: e.target.checked })} /> Show as Anonymous</label>
                      <label className="block text-xs text-gray-600">Campaign
                        <select className={selectCls + " w-full mt-1 h-8 bg-white"} value={edit.campaign} onChange={(e) => setEdit({ ...edit, campaign: e.target.value, team: "" })}>
                          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}{c.is_active ? "" : " (closed)"}</option>)}
                        </select>
                      </label>
                      <label className="block text-xs text-gray-600">Team
                        <select className={selectCls + " w-full mt-1 h-8 bg-white"} value={edit.team} onChange={(e) => setEdit({ ...edit, team: e.target.value })}>
                          <option value="">No team</option>
                          {teams.filter((t) => (t.is_active || t.id === edit.team) && (!t.campaign_id || t.campaign_id === edit.campaign || t.id === edit.team || edit.campaign === org.archive?.support)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                      </label>
                      <div className="flex gap-2"><Button size="sm" onClick={saveEdit}>Save</Button><Button size="sm" variant="outline" onClick={() => setEdit(null)}>Cancel</Button></div>
                      <p className="text-[11px] text-gray-500">Changing the amount here never charges or refunds anyone. Every change shows in Activity, with Undo.</p>
                    </div>
                  )}
                  <p className="text-xs text-gray-500">{[d.email, d.phone, d.cardholder_name && `card: ${d.cardholder_name}`].filter(Boolean).join(" · ")}</p>
                  {(d.parnas_type && d.parnas_type !== "none") && <p className="text-xs text-brand/80">{sponsorLabel(campaigns.find((c) => c.id === d.campaign_id), d.parnas_type)}{d.parnas_sponsor ? ` · sponsored by ${d.parnas_sponsor}` : ""}{d.parnas_message ? ` · “${d.parnas_message}”` : ""}</p>}
                  {d.team_id && <p className="text-xs text-brand/80">Team: {tName(d.team_id)}</p>}
                  {d.notes && <p className="text-xs text-amber-700">{d.notes}</p>}
                </td>
                <td className="p-3 whitespace-nowrap">
                  {money(d.amount, 2)}
                  <p className="text-xs text-gray-500">{d.is_recurring_renewal ? "renewal charge" : d.kind === "pledge" ? `${d.recurring_count} × every ${d.recurring_interval}` : d.kind === "membership" ? `membership / ${d.recurring_interval || "one time"}${d.membership_status === "cancelled" ? " (cancelled)" : ""}` : ""}</p>
                </td>
                <td className="p-3">{cName(d.campaign_id)}</td>
                <td className="p-3">{{ cash: "Cash", credit_card: "Card", ojc_donors_fund: "Donors Fund", matbia: "Matbia", ojc: "OJC", pledger: "Pledger", zelle: "Zelle" }[d.donation_source]}</td>
                <td className="p-3">
                  {isPledged(d) ? <span className="text-amber-700 font-medium">Pledged</span> : d.status === "completed" ? "Received" : d.status}
                  {isPledged(d) && <p className="text-xs text-gray-500">since {new Date(d.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</p>}
                  {isPledged(d) && <div className="flex gap-1 mt-1">
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => markReceived(d)}>Money in</Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-red-600" onClick={() => cancelPledge(d)}>Cancel</Button>
                  </div>}
                  {d.status === "completed" && d.kind === "one_time" && d.donation_source === "cash" && !d.stripe_payment_intent_id &&
                    <button type="button" className="block text-[11px] text-gray-500 underline mt-1" onClick={() => patch(d.id, { status: "pledged" })}>Mark as pledge</button>}
                </td>
                <td className="p-3">
                  <div className="flex gap-1 justify-end">
                    {busyId === d.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <>
                      {d.status === "completed" && <Button size="icon" variant="ghost" title={d.receipt_sent ? "Resend receipt" : "Send receipt"} onClick={() => receipt(d)}>{d.receipt_sent ? <MailCheck className="w-4 h-4 text-green-600" /> : <Mail className="w-4 h-4" />}</Button>}
                      {d.kind === "pledge" && !d.is_recurring_renewal && d.recurring_interval === "month" && !d.stripe_subscription_id && d.status === "completed" && <Button size="icon" variant="ghost" title="Link for donor to save a card for the remaining months" onClick={() => setupLink(d)}><Link2 className="w-4 h-4" /></Button>}
                      {d.stripe_subscription_id && d.kind === "membership" && d.membership_status !== "cancelled" && !d.is_recurring_renewal && <Button size="icon" variant="ghost" title="Cancel automatic billing" onClick={() => cancelMembership(d)}><XCircle className="w-4 h-4" /></Button>}
                      <Button size="icon" variant="ghost" title="Edit name, amount, campaign or team" onClick={() => edit?.id === d.id ? setEdit(null) : startEdit(d)}><Pencil className="w-4 h-4" /></Button>
                      <Button size="icon" variant="ghost" title={d.show_on_projector ? "Hide from screen and totals" : "Show on screen"} onClick={() => patch(d.id, { show_on_projector: !d.show_on_projector })}>{d.show_on_projector ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}</Button>
                      {handEntered(d) && <Button size="icon" variant="ghost" title="Split into two gifts" onClick={() => split(d)}><Split className="w-4 h-4" /></Button>}
                      {(d.status === "completed" || isPledged(d)) && <Button size="icon" variant="ghost" title="Mark as a duplicate" onClick={() => duplicate(d)}><CopyX className="w-4 h-4" /></Button>}
                      <Button size="icon" variant="ghost" title="Delete" onClick={() => remove(d)}><Trash2 className="w-4 h-4 text-red-500" /></Button>
                    </>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="p-8 text-center text-gray-400">No donations match.</p>}
        {rows.length > 500 && <p className="p-3 text-center text-xs text-gray-400">Showing the first 500. Use Export for the full list.</p>}
      </div>
    </div>
  );
}
