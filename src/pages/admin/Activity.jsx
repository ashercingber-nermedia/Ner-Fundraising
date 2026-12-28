import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useOrg, useCampaigns } from "@/lib/org";
import { money, supabase } from "@/lib/supabase";

// Every change an admin made to a gift (Admin > Activity), newest first, with Undo.
const FIELDS = {
  amount: "amount", status: "status", campaign_id: "campaign", team_id: "team", donor_name: "donor name", display_name: "name on the site",
  is_anonymous: "anonymous", show_on_projector: "shown on the site", notes: "notes", email: "email", phone: "phone",
};
const STATUS = { completed: "received", pledged: "pledged", cancelled: "cancelled", pending: "pending" };

export default function Activity() {
  const { org } = useOrg();
  const { campaigns } = useCampaigns();
  const qc = useQueryClient();
  const { data: changes = [], isLoading } = useQuery({
    queryKey: ["donation_changes", org.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("donation_changes").select("*").eq("org_id", org.id).order("id", { ascending: false }).limit(300);
      if (error) throw error;
      return data;
    },
  });
  const { data: teams = [] } = useQuery({
    queryKey: ["teams", org.id, "names"],
    queryFn: async () => (await supabase.from("teams").select("id, name").eq("org_id", org.id)).data || [],
  });
  const cName = (id) => campaigns.find((c) => c.id === id)?.name || "another campaign";
  const tName = (id) => (id ? teams.find((t) => t.id === id)?.name || "a team" : "no team");
  const show = (k, v) => k === "amount" ? money(v, 2) : k === "status" ? STATUS[v] || v : k === "campaign_id" ? cName(v) : k === "team_id" ? tName(v)
    : typeof v === "boolean" ? (v ? "yes" : "no") : v === null || v === "" ? "(blank)" : String(v);
  const who = (r) => r.donor_name || r.display_name || "a donor";

  const describe = (c) => {
    const [b] = c.before, [a] = c.after;
    if (c.action === "added") return `Added ${money(a.amount, 2)} from ${who(a)}${a.status === "pledged" ? " as a pledge" : ""}`;
    if (c.action === "deleted") return `Deleted ${money(b.amount, 2)} from ${who(b)}`;
    if (c.action === "merged") return `Merged ${money(c.before[1].amount, 2)} from ${who(c.before[1])} into ${money(b.amount, 2)} from ${who(b)} (now ${money(a.amount, 2)})`;
    if (c.action === "split") return `Split ${money(b.amount, 2)} from ${who(b)} into ${c.after.map((x) => money(x.amount, 2)).join(" and ")}`;
    const diffs = Object.keys(FIELDS).filter((k) => JSON.stringify(b?.[k]) !== JSON.stringify(a?.[k]));
    if (!diffs.length) return `Changed ${money(b.amount, 2)} from ${who(b)}`;
    return `${who(b)} (${money(b.amount, 2)}): ` + diffs.map((k) => `${FIELDS[k]} ${show(k, b[k])} → ${show(k, a[k])}`).join("; ");
  };

  const undo = async (c) => {
    if (!window.confirm(`Undo this change?\n\n${describe(c)}`)) return;
    const { error } = await supabase.rpc("undo_donation_change", { p_change: c.id });
    if (error) return toast.error(error.message);
    toast.success("Undone");
    ["donation_changes", "donations", "feed"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  };

  if (isLoading) return <Loader2 className="w-6 h-6 animate-spin mx-auto mt-10 text-brand" />;
  return (
    <div className="space-y-3 max-w-4xl">
      <div>
        <h2 className="text-xl font-semibold text-brand">Activity</h2>
        <p className="text-sm text-brand/70">Every change an admin made to a gift, newest first. Undo puts the gift back the way it was. Gifts from the website aren't listed here.</p>
      </div>
      {changes.length === 0 && <p className="p-8 text-center text-gray-400 bg-white rounded-xl">No changes yet.</p>}
      <div className="bg-white rounded-xl shadow divide-y">
        {changes.map((c) => (
          <div key={c.id} className={`p-3 flex gap-3 items-start ${c.undone_at ? "opacity-50" : ""}`}>
            <div className="flex-1 min-w-0">
              <p className="text-sm text-brand break-words">{describe(c)}</p>
              <p className="text-xs text-gray-500">
                {new Date(c.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {c.user_email || "admin"}
                {c.undone_at && ` · undone by ${c.undone_by || "admin"}`}
              </p>
            </div>
            {!c.undone_at && <Button size="sm" variant="outline" onClick={() => undo(c)}><Undo2 className="w-4 h-4 mr-1" />Undo</Button>}
          </div>
        ))}
      </div>
    </div>
  );
}
