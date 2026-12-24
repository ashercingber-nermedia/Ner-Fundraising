import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { useCampaigns, useFeed, useOrg } from "@/lib/org";
import { money } from "@/lib/supabase";

// Two campaigns shown to the public as one big campaign: two stages, each finished or still open.
// Turned on per organization with theme.combined = { title, stages: [{ campaign: id, label }, { campaign: id, label }] }.
// Only the display is joined. Each campaign keeps its own donations, goal and reports.
export function useCombined(campaignId = null) {
  const { org } = useOrg();
  const { listed } = useCampaigns();
  const setup = org?.theme?.combined;
  const pair = (setup?.stages || []).map((s) => ({ label: s.label, c: listed.find((c) => c.id === s.campaign) }));
  const on = pair.length === 2 && pair.every((s) => s.c && Number(s.c.goal_amount) > 0);
  const [first, second] = on ? pair : [];
  const wanted = on && (!campaignId || pair.some((s) => s.c.id === campaignId));
  const a = useFeed(wanted ? first.c.id : null, 30000);
  const b = useFeed(wanted ? second.c.id : null, 8000);
  if (!wanted) return null;
  const stages = [[first, a.data], [second, b.data]].map(([s, feed]) => ({ label: s.label, c: s.c, goal: Number(s.c.goal_amount), raised: Number(feed?.raised || 0), donors: Number(feed?.donors || 0) }));
  const sum = (k) => stages.reduce((n, s) => n + s[k], 0);
  const donations = [...(a.data?.donations || []), ...(b.data?.donations || [])].sort((x, y) => new Date(y.created_at) - new Date(x.created_at));
  // One public page for both stages: the one that is still open (the later one first), which also holds the teams
  const page = [second.c, first.c].find((c) => !c.is_closed) || second.c;
  return { title: setup.title, stages, open: stages.filter((s) => !s.c.is_closed), page, donations, ready: !!a.data && !!b.data, raised: sum("raised"), goal: sum("goal"), donors: sum("donors") };
}

// Closed by hand counts as complete; an archived campaign keeps showing its real numbers
const finished = (c) => c.is_closed && !c.archived;

export default function CombinedTotal({ combined, className = "" }) {
  const { stages, ready, raised, goal, donors } = combined;
  if (!ready) return <div className={`combined ${className}`} aria-busy="true"><div className="combined-number">—</div></div>;
  const percent = Math.floor((raised / goal) * 100);
  const left = Math.max(goal - raised, 0);
  return (
    <div className={`combined ${className}`}>
      <div className="combined-number">{money(raised)}</div>
      <div className="combined-goal">raised of <strong>{money(goal)}</strong> · <strong>{percent}% done</strong></div>
      <div className="combined-bar" role="progressbar" aria-label="Total raised" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(percent, 100)}>
        {stages.map((s) => {
          const done = finished(s.c) || s.raised >= s.goal;
          return <div key={s.c.id} className={done ? "done" : ""} style={{ flexGrow: s.goal }}><i style={{ width: `${Math.min((s.raised / s.goal) * 100, 100)}%` }} />{done && <span><Check aria-hidden="true" /> Completed</span>}</div>;
        })}
      </div>
      <div className="combined-stages">
        {stages.map((s) => (
          <div key={s.c.id} style={{ flexGrow: s.goal }}>
            <b>{s.label} · {finished(s.c) ? 100 : Math.floor((s.raised / s.goal) * 100)}%</b>
            <span>{finished(s.c) ? money(s.raised) : <>{money(s.raised)} of {money(s.goal)}</>}</span>
          </div>
        ))}
      </div>
      <div className="combined-foot"><span>{left > 0 ? `${money(left)} to go` : "Goal reached"}</span><span>{donors} donations</span></div>
    </div>
  );
}

// On the donate form: the donor picks which stage the gift goes to
export function StagePicker({ combined, campaignId, query = "" }) {
  if (combined.open.length < 2) return null;
  return (
    <div className="stage-picker">
      <h2>What is your gift for?</h2>
      <div>
        {combined.open.map((s) => (
          <Link key={s.c.id} replace to={`/c/${s.c.slug}/donate${query}`} className={s.c.id === campaignId ? "on" : ""} aria-current={s.c.id === campaignId ? "true" : undefined}>
            <strong>{s.label}</strong>
            {combined.ready && <span>{money(Math.max(s.goal - s.raised, 0))} to go</span>}
          </Link>
        ))}
      </div>
    </div>
  );
}
