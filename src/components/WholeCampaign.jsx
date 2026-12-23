import { useState } from "react";
import { Check, ChevronRight } from "lucide-react";
import { useCampaigns, useFeed, useOrg } from "@/lib/org";
import { money } from "@/lib/supabase";

// Shows a campaign that stands on its own page as one part of the whole effort (up to three parts).
// Turned on with theme.whole = { on: campaign id, stages: [{ campaign: id, label, goal }] }.
// Only the display is joined: gifts on the page still go to that page's own campaign.
export function useWhole(campaignId) {
  const { org } = useOrg();
  const { everyone = [] } = useCampaigns();
  const setup = org?.theme?.whole;
  const on = !!campaignId && setup?.on === campaignId && setup.stages?.length <= 3;
  const id = (i) => (on ? setup.stages[i]?.campaign : null) || null;
  const feeds = [useFeed(id(0), 30000), useFeed(id(1), 30000), useFeed(id(2), 8000)];
  if (!on) return null;
  const stages = setup.stages.map((s, i) => ({
    id: s.campaign, label: s.label, goal: Number(s.goal), mine: s.campaign === campaignId,
    closed: !!everyone.find((c) => c.id === s.campaign)?.is_closed,
    raised: Number(feeds[i].data?.raised || 0), donors: Number(feeds[i].data?.donors || 0),
    donations: (feeds[i].data?.donations || []).map((d) => ({ ...d, part: s.label })),
  }));
  const sum = (k) => stages.reduce((n, s) => n + s[k], 0);
  return { stages, ready: stages.every((_, i) => feeds[i].data), raised: sum("raised"), goal: sum("goal"), donors: sum("donors") };
}

export function WholeTotal({ whole, picked, onPick }) {
  const { stages, ready, raised, goal, donors } = whole;
  if (!ready) return <div className="combined on-dark whole"><div className="combined-number">—</div></div>;
  const mine = stages.find((s) => s.mine);
  return (
    <div className="combined on-dark whole">
      <div className="combined-number">{money(raised)}</div>
      <div className="combined-goal">raised of <strong>{money(goal)}</strong> · <strong>{Math.floor((raised / goal) * 100)}% done</strong></div>
      <div className="combined-bar" aria-hidden="true">
        {stages.map((s, i) => <div key={s.id} className={`part-${i}`} style={{ flexGrow: s.goal }}><i style={{ width: `${s.closed ? 100 : Math.min((s.raised / s.goal) * 100, 100)}%` }} /></div>)}
      </div>
      <div className="whole-parts">
        {stages.map((s, i) => (
          <button type="button" key={s.id} className={`part-${i}`} aria-pressed={picked === s.id} onClick={() => onPick(s.id)}>
            <i aria-hidden="true" />
            <span><b>{s.label}</b><small>{money(s.raised)} of {money(s.goal)}</small></span>
            <strong>{s.closed ? <Check size={18} aria-label="Completed" /> : `${Math.floor((s.raised / s.goal) * 100)}%`}</strong>
            <em>See donors <ChevronRight size={14} aria-hidden="true" /></em>
          </button>
        ))}
      </div>
      <div className="combined-foot"><span>{mine.label}: {money(Math.max(mine.goal - mine.raised, 0))} to go</span><span>{donors} donations</span></div>
    </div>
  );
}

// Everyone who gave, biggest gifts first, with a tab for each part
export function WholeDonors({ whole, picked, onPick }) {
  const [more, setMore] = useState(10);
  const part = whole.stages.find((s) => s.id === picked);
  const list = (part ? part.donations : whole.stages.flatMap((s) => s.donations)).slice().sort((a, b) => b.amount - a.amount);
  const choose = (id) => { onPick(id); setMore(10); };
  return (
    <section className="panel whole-donors" id="donors">
      <div className="eyebrow">Biggest gifts first</div>
      <h2>See who gave</h2>
      <div className="whole-tabs">
        {[{ id: null, label: "Everyone" }, ...whole.stages].map((s) => <button type="button" key={s.id || "all"} aria-pressed={picked === s.id} onClick={() => choose(s.id)}>{s.label}</button>)}
      </div>
      <div className="member-list">
        {list.slice(0, more).map((d) => (
          <div className="member-row donor-row" key={d.id}>
            <span>{d.display_name}{!part && <small>{d.part}</small>}</span>
            <strong>{money(d.amount)}</strong>
          </div>
        ))}
        {whole.ready && list.length === 0 && <p className="muted">Be the first to give.</p>}
      </div>
      {list.length > more && <button type="button" className="see-all" onClick={() => setMore((n) => (n < 50 ? 50 : list.length))}>Show more ({list.length - more})</button>}
    </section>
  );
}
