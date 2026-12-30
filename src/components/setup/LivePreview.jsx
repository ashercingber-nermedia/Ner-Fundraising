import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Flame, Monitor, Smartphone } from "lucide-react";
import OrgHero from "@/components/OrgHero";
import { shortAddress, stockImage } from "@/components/SiteLayout";
import { hexToRgb } from "@/lib/org";
import { money } from "@/lib/supabase";

// The home page as donors will see it, drawn inside a frame so phone and computer layouts are real.
const SIZES = { phone: 390, computer: 1200 };

export default function LivePreview({ org, campaign }) {
  const [device, setDevice] = useState("computer");
  const [body, setBody] = useState(null);
  const [boxWidth, setBoxWidth] = useState(0);
  const frame = useRef(null), box = useRef(null);
  const width = SIZES[device], height = device === "phone" ? 760 : 860;
  const scale = boxWidth ? Math.min(1, boxWidth / width) : 0.4;
  const t = org.theme || {};

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setBoxWidth(e.contentRect.width));
    ro.observe(box.current);
    const doc = frame.current.contentDocument;
    document.querySelectorAll('style,link[rel="stylesheet"]').forEach((n) => doc.head.appendChild(n.cloneNode(true)));
    setBody(doc.body);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!body) return;
    const root = body.ownerDocument.documentElement;
    root.style.setProperty("--brand-rgb", hexToRgb(t.brand, "15 23 42"));
    root.style.setProperty("--gold-rgb", hexToRgb(t.accent, "197 160 89"));
    root.style.setProperty("--canvas-rgb", hexToRgb(t.canvas, "248 245 240"));
    if (t.heading_font) root.style.setProperty("--org-heading", `'${t.heading_font}', Georgia, serif`);
    root.classList.toggle("theme-marble", t.layout === "marble");
  }, [body, t.brand, t.accent, t.canvas, t.heading_font, t.layout]);

  const goal = Number(campaign.goal_amount || 0);
  const tab = (key, Icon, label) => (
    <button type="button" onClick={() => setDevice(key)} aria-pressed={device === key}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm ${device === key ? "bg-brand text-white" : "text-brand/70 hover:bg-brand/5"}`}><Icon className="w-4 h-4" />{label}</button>
  );
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <p className="font-semibold text-brand">How your page will look</p>
        <div className="flex gap-1">{tab("computer", Monitor, "Computer")}{tab("phone", Smartphone, "Phone")}</div>
      </div>
      <div ref={box} className="w-full">
        <div className="mx-auto rounded-xl border border-brand/15 overflow-hidden shadow-lg bg-white" style={{ width: width * scale, height: height * scale }}>
          <iframe ref={frame} title="Preview of your page" tabIndex={-1} className="pointer-events-none block border-0 origin-top-left" style={{ width, height, transform: `scale(${scale})` }} />
        </div>
      </div>
      {body && createPortal(
        <div className="ner">
          <header className="org-bar"><div className="wrap org-inner">
            <span className="org-brand">
              {org.logo_url ? <span className="org-logo"><img src={org.logo_url} alt="" /></span> : <span className="org-mark"><Flame size={22} /></span>}
              <span><strong>{org.name}</strong>{shortAddress(org.address) && <small>{shortAddress(org.address)}</small>}</span>
            </span>
            <nav className="org-nav"><span className="ner-btn gold">Donate</span></nav>
          </div></header>
          <main>
            <OrgHero org={org}><span className="ner-btn gold">Donate now <ArrowRight size={17} /></span></OrgHero>
            <section className="wrap campaigns"><div className="campaign-grid count-1"><div className="campaign-card">
              <div className="card-image"><img src={stockImage(campaign, 0, org)} alt="" /></div>
              <div className="card-body"><h3 dir="auto">{campaign.name}</h3><p dir="auto">{campaign.headline}</p>
                <div className="goal-line"><strong>{money(0)}</strong>{goal > 0 && <small>of {money(goal)}</small>}</div>
                {goal > 0 && <div className="progress"><i style={{ width: "0%" }} /></div>}
              </div>
            </div></div></section>
          </main>
        </div>, body)}
    </div>
  );
}
