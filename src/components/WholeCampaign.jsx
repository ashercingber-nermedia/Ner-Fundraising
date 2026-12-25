import { useState } from "react";
import { Check } from "lucide-react";
import { useCampaigns, useFeed, useOrg } from "@/lib/org";
import { money } from "@/lib/supabase";

// Shows a campaign that stands on its own page as one part of the whole effort (up to three parts).
// Turned on with theme.whole = { on: campaign id, stages: [{ campaign: id, label, goal, short }] }; short names the donor-list button.
// theme.whole.extra = { campaign, label } adds a campaign with no goal of its own (gifts since the archive) to the big total.
// Only the display is joined: gifts on the page still go to that page's own campaign.
export function useWhole(campaignId) {
  const { org } = useOrg();
  const { everyone = [] } = useCampaigns();
  const setup = org?.theme?.whole;
  const on = !!campaignId && setup?.on === campaignId && setup.stages?.length <= 3;
  const id = (i) => (on ? setup.stages[i]?.campaign : null) || null;
  const feeds = [useFeed(id(0), 30000), useFeed(id(1), 30000), useFeed(id(2), 8000)];
  const extraSetup = (on && setup.extra?.campaign && setup.extra) || null;
  const extraFeed = useFeed(extraSetup?.campaign || null, 30000);
  if (!on) return null;
  const stages = setup.stages.map((s, i) => ({
    id: s.campaign, label: s.label, short: s.short, goal: Number(s.goal), mine: s.campaign === campaignId,
    closed: !!everyone.find((c) => c.id === s.campaign)?.is_closed,
    raised: Number(feeds[i].data?.raised || 0), donors: Number(feeds[i].data?.donors || 0),
    donations: feeds[i].data?.donations || [],
  }));
  const sum = (k) => stages.reduce((n, s) => n + s[k], 0);
  const extra = extraSetup && { label: extraSetup.label, raised: Number(extraFeed.data?.raised || 0), donors: Number(extraFeed.data?.donors || 0) };
  return {
    stages, extra, ready: stages.every((_, i) => feeds[i].data) && (!extra || !!extraFeed.data),
    raised: sum("raised") + (extra?.raised || 0), goal: sum("goal"), donors: sum("donors") + (extra?.donors || 0),
  };
}

export function WholeTotal({ whole }) {
  const { stages, extra, ready, raised, goal, donors } = whole;
  if (!ready) return <div className="combined on-dark whole"><div className="combined-number">—</div></div>;
  const mine = stages.find((s) => s.mine);
  return (
    <div className="combined on-dark whole">
      <div className="combined-number">{money(raised)}</div>
      <div className="combined-goal">raised of <strong>{money(goal)}</strong> · <strong>{Math.floor((raised / goal) * 100)}% done</strong></div>
      <div className="combined-bar" aria-hidden="true">
        {stages.map((s, i) => <div key={s.id} className={`part-${i}`} style={{ flexGrow: s.goal }}><i style={{ width: `${s.closed ? 100 : Math.min((s.raised / s.goal) * 100, 100)}%` }} /></div>)}
        {extra?.raised > 0 && <div className="part-extra" style={{ flexGrow: extra.raised }}><i style={{ width: "100%" }} /></div>}
      </div>
      <div className="whole-parts">
        {stages.map((s, i) => (
          <div key={s.id} className={`part-${i}`}>
            <i aria-hidden="true" />
            <span><b>{s.label}</b><small>{money(s.raised)} of {money(s.goal)}</small></span>
            <strong>{s.closed ? <Check size={18} aria-label="Completed" /> : `${Math.floor((s.raised / s.goal) * 100)}%`}</strong>
          </div>
        ))}
        {extra?.raised > 0 && (
          <div className="part-extra">
            <i aria-hidden="true" />
            <span><b>{extra.label}</b><small>{money(extra.raised)}</small></span>
          </div>
        )}
      </div>
      <div className="combined-foot"><span>{mine.label}: {money(Math.max(mine.goal - mine.raised, 0))} to go</span><span>{donors} donations</span></div>
    </div>
  );
}

// Everyone who gave to any part, biggest gifts first, with a button for only this page's own donations
export function WholeDonors({ whole }) {
  const [more, setMore] = useState(10);
  const [own, setOwn] = useState(false);
  const mine = whole.stages.find((s) => s.mine);
  const list = (own ? [mine] : whole.stages).flatMap((s) => s.donations).sort((a, b) => b.amount - a.amount);
  return (
    <section className="panel">
      <div className="eyebrow">Our community</div>
      <h2>See who gave</h2>
      <div className="whole-tabs">
        {[[false, "All donations"], [true, `${mine.short || mine.label} donations`]].map(([v, text]) => (
          <button type="button" key={text} aria-pressed={own === v} onClick={() => { setOwn(v); setMore(10); }}>{text}</button>
        ))}
      </div>
      <div className="member-list">
        {list.slice(0, more).map((d) => (
          <div className="member-row donor-row" key={d.id}><span>{d.display_name}</span><strong>{money(d.amount)}</strong></div>
        ))}
        {whole.ready && list.length === 0 && <p className="muted">Be the first to give.</p>}
      </div>
      {list.length > more && <button type="button" className="see-all" onClick={() => setMore((n) => (n < 50 ? 50 : list.length))}>Show more ({list.length - more})</button>}
    </section>
  );
}
