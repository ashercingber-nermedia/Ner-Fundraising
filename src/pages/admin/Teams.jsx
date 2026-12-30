import { useState } from "react";
import { teamRef } from "@/lib/team";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ImagePlus, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useOrg, useCampaigns } from "@/lib/org";
import { api, money, supabase, uploadAsset } from "@/lib/supabase";
import { readRecipients, shareMessage, shareText } from "@/lib/share";
import { selectCls, useDonations } from "@/pages/admin/Admin";

export function useTeams() {
  const { org } = useOrg();
  return useQuery({
    queryKey: ["teams", org.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("teams").select("*").eq("org_id", org.id).order("sort_order").order("created_at");
      if (error) throw error;
      return data;
    },
  });
}

const BLANK = { name: "", goal: "", campaign_id: "", photo_url: "", is_active: true };

// ───────────── Fundraising teams: each one gets a card with its own goal and "Donate to this team" button ─────────────
export default function Teams() {
  const { org, reloadOrg } = useOrg();
  const { campaigns } = useCampaigns();
  const [message, setMessage] = useState(() => shareMessage(org));
  const { data: teams = [], isLoading } = useTeams();
  const { data: donations = [] } = useDonations();
  const qc = useQueryClient();
  const [t, setT] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setT((x) => ({ ...x, [k]: v }));
  const reload = () => { qc.invalidateQueries({ queryKey: ["teams"] }); qc.invalidateQueries({ queryKey: ["feed"] }); };
  const raised = (id) => donations.filter((d) => d.team_id === id && (d.status === "completed" || d.status === "pledged") && !d.is_recurring_renewal).reduce((n, d) => n + Number(d.amount), 0);
  const regular = campaigns.filter((c) => c.type === "regular");

  const copy = async (text, done) => {
    try { await navigator.clipboard.writeText(text); toast.success(done); } catch { window.prompt("Copy this:", text); }
  };
  const saveMessage = async () => {
    const { error } = await supabase.from("organizations").update({ theme: { ...(org.theme || {}), share_message: message.trim() } }).eq("id", org.id);
    if (error) toast.error(error.message); else { toast.success("Message saved"); reloadOrg(); }
  };

  const [send, setSend] = useState(null); // { id, to } while one Send box is open
  const sendNow = async (text) => {
    const { phones, emails } = readRecipients(send.to);
    const what = [phones.length && `${phones.length} text${phones.length > 1 ? "s" : ""}`, emails.length && `${emails.length} email${emails.length > 1 ? "s" : ""}`].filter(Boolean).join(" and ");
    if (!window.confirm(`Send ${what} now?`)) return;
    setBusy(true);
    try {
      const r = await api("share_send", { org_id: org.id, message: text, phones, emails }, "texts");
      if (r.texts || r.emails) toast.success(`Sent ${r.texts} texts and ${r.emails} emails`);
      r.errors.forEach((m) => toast.error(m, { duration: 15000 }));
      if (!r.errors.length) setSend(null);
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  };

  // Send, WhatsApp and Copy message for one link (the main page or a team)
  const shareTools = (id, link) => {
    const text = shareText(message, link);
    const found = send?.id === id ? readRecipients(send.to) : null;
    return (
      <>
        <div className="w-full flex gap-1 flex-wrap justify-end">
          <Button size="sm" className="bg-brand hover:bg-brand/90" onClick={() => setSend(found ? null : { id, to: "" })}>Send</Button>
          <Button size="sm" variant="outline" asChild><a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a></Button>
          <Button size="sm" variant="outline" onClick={() => copy(text, "Message copied")}>Copy message</Button>
        </div>
        {found && (
          <div className="w-full space-y-2">
            <Label htmlFor={`send-${id}`}>Cell numbers and emails, one per line</Label>
            <textarea id={`send-${id}`} autoFocus className={selectCls + " w-full h-28 py-2"} value={send.to} onChange={(e) => setSend({ id, to: e.target.value })} />
            <p className="text-xs text-brand/60">{found.phones.length} numbers, {found.emails.length} emails. Each person gets it separately. Texts go from your Connext number.</p>
            {found.skipped.length > 0 && <p className="text-xs text-red-600">Not a number or email, will be skipped: {found.skipped.join(", ")}</p>}
            <Button size="sm" className="bg-brand hover:bg-brand/90" disabled={busy || (!found.phones.length && !found.emails.length)} onClick={() => sendNow(text)}>{busy ? "Sending..." : "Send now"}</Button>
          </div>
        )}
      </>
    );
  };
  const mainLink = `${window.location.origin}/`;

  const photo = async (file) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return toast.error("Choose a JPG, PNG or WebP photo.");
    setBusy(true);
    try { set("photo_url", await uploadAsset(org.id, file)); } catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  const save = async (e) => {
    e.preventDefault();
    if (!t.name.trim()) return toast.error("Enter the team's name.");
    if (t.goal !== "" && t.goal != null && !(Number(t.goal) > 0)) return toast.error("Enter a goal above $0, or leave it blank.");
    setBusy(true);
    const row = { org_id: org.id, name: t.name.trim(), goal: Number(t.goal) > 0 ? Number(t.goal) : null, campaign_id: t.campaign_id || null, photo_url: t.photo_url || null, is_active: !!t.is_active };
    const res = t.id ? await supabase.from("teams").update(row).eq("id", t.id) : await supabase.from("teams").insert({ ...row, sort_order: teams.length });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(t.id ? "Team updated" : "Team added"); setT(null); reload();
  };
  const remove = async (x) => {
    if (!window.confirm(`Delete the team "${x.name}"? Donations already given through it stay, without the team name.`)) return;
    const { error } = await supabase.from("teams").delete().eq("id", x.id);
    if (error) toast.error(error.message); else { if (t?.id === x.id) setT(null); reload(); }
  };
  const move = async (i, dir) => {
    const a = teams[i], b = teams[i + dir];
    if (!a || !b) return;
    await supabase.from("teams").update({ sort_order: i + dir }).eq("id", a.id);
    await supabase.from("teams").update({ sort_order: i }).eq("id", b.id);
    reload();
  };

  return (
    <div className="grid lg:grid-cols-[1fr_380px] gap-6 items-start">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold text-brand">Fundraising teams</h2>
          <Button className="bg-brand hover:bg-brand/90" onClick={() => setT({ ...BLANK })}><Plus className="w-4 h-4 mr-1" />Add team</Button>
        </div>
        <p className="text-sm text-brand/60">Teams show on the campaign page with their own goal and a "Donate to this team" button. Share a team's link and every gift through it is credited to the team.</p>
        <Card>
          <CardContent className="p-3 space-y-2">
            <Label htmlFor="share-message">Message to share</Label>
            <textarea id="share-message" className={selectCls + " w-full h-40 py-2"} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={1500} />
            <p className="text-xs text-brand/60">Send, WhatsApp and Copy message use this. {"{link}"} becomes the link you're sharing.</p>
            <Button size="sm" variant="outline" onClick={saveMessage} disabled={message.trim() === shareMessage(org)}>Save message</Button>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3 flex items-center gap-3 flex-wrap">
            <div className="flex-1 min-w-[180px]">
              <p className="font-semibold text-brand">Main page</p>
              <p className="text-sm text-brand/70 break-all">{mainLink}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => copy(mainLink, "Main link copied")}>Copy link</Button>
            {shareTools("main", mainLink)}
          </CardContent>
        </Card>
        {isLoading && <Loader2 className="w-6 h-6 animate-spin text-brand" />}
        {!isLoading && teams.length === 0 && <p className="text-brand/60">No teams yet.</p>}
        {teams.map((x, i) => {
          const r = raised(x.id);
          const campaign = campaigns.find((c) => c.id === x.campaign_id);
          const link = `${window.location.origin}/team/${teamRef(x, teams)}`;
          return (
            <Card key={x.id} className={x.is_active ? "" : "opacity-50"}>
              <CardContent className="p-3 flex items-center gap-3 flex-wrap">
                {x.photo_url ? <img src={x.photo_url} alt="" className="w-16 h-16 rounded object-cover" /> : <div className="w-16 h-16 rounded bg-brand/10" />}
                <div className="flex-1 min-w-[180px]">
                  <p className="font-semibold text-brand">{x.name}{!x.is_active && " (hidden)"}</p>
                  <p className="text-sm text-brand/70">{money(r)}{Number(x.goal) > 0 ? ` of ${money(x.goal)}` : " raised"} · {campaign ? campaign.name : "all campaigns"}</p>
                  {Number(x.goal) > 0 && <div className="h-1.5 bg-brand/10 rounded-full overflow-hidden mt-1 max-w-xs"><div className="h-full bg-gold" style={{ width: `${Math.min((r / Number(x.goal)) * 100, 100)}%` }} /></div>}
                </div>
                <div className="flex gap-1 flex-wrap">
                  <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} title="Move up">↑</Button>
                  <Button size="sm" variant="ghost" disabled={i === teams.length - 1} onClick={() => move(i, 1)} title="Move down">↓</Button>
                  <Button size="sm" variant="outline" onClick={() => copy(link, "Team link copied")}>Copy link</Button>
                  <Button size="sm" variant="outline" onClick={() => setT({ ...x, campaign_id: x.campaign_id || "" })}><Pencil className="w-3.5 h-3.5" /></Button>
                  <Button size="sm" variant="ghost" className="text-red-600" onClick={() => remove(x)}><Trash2 className="w-3.5 h-3.5" /></Button>
                </div>
                {shareTools(x.id, link)}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {t && (
        <Card className="lg:sticky lg:top-4">
          <CardHeader><CardTitle className="text-brand text-lg">{t.id ? "Edit team" : "New team"}</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={save} className="space-y-3">
              <div><Label>Team name</Label><Input value={t.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Ezriel Shulman & Menachem Tessler" maxLength={200} required /></div>
              <div><Label>Goal ($) <span className="font-normal text-brand/50">optional</span></Label><Input type="number" min="1" step="1" placeholder="No goal, show amount raised" value={t.goal ?? ""} onChange={(e) => set("goal", e.target.value)} /></div>
              <div><Label>Campaign</Label>
                <select className={selectCls + " w-full"} value={t.campaign_id} onChange={(e) => set("campaign_id", e.target.value)}>
                  <option value="">Every campaign</option>
                  {regular.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></div>
              <div><Label>Photo</Label>
                <div className="flex items-center gap-3">
                  {t.photo_url ? <img src={t.photo_url} alt="" className="w-20 h-16 rounded object-cover" /> : <div className="w-20 h-16 rounded bg-brand/10 grid place-items-center"><ImagePlus className="w-5 h-5 text-brand/40" /></div>}
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => e.target.files[0] && photo(e.target.files[0])} className="text-sm" />
                </div></div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!t.is_active} onChange={(e) => set("is_active", e.target.checked)} />Show on the site</label>
              <div className="flex gap-2">
                <Button type="submit" disabled={busy} className="bg-brand hover:bg-brand/90">{busy ? "Saving..." : "Save team"}</Button>
                <Button type="button" variant="outline" onClick={() => setT(null)}>Cancel</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
