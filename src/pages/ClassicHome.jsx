import { Link } from "react-router-dom";
import { teamRef } from "@/lib/team";
import { AnimatePresence, motion } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";
import { Heart } from "lucide-react";
import NerBadge from "@/components/NerBadge";
import { useCampaigns, useFeed, useOrg, Spinner } from "@/lib/org";
import { money } from "@/lib/supabase";
import { levelsOf, sponsorLabel } from "@/lib/sponsor";

// "Classic" one-page screen (logo and stats on the left, live donations on the right).
// Used as an organization's home page when its theme has layout: "classic"; doubles as the projector screen.
export default function ClassicHome() {
  const { org } = useOrg();
  const { defaultCampaign: c, isLoading } = useCampaigns();
  const { data: feed } = useFeed(c?.id, 5000);
  if (isLoading) return <Spinner />;
  if (!c) return <Spinner />;

  const goal = Number(c.goal_amount || 0);
  const raised = Number(feed?.raised || 0);
  const pct = goal > 0 ? (raised / goal) * 100 : 0;
  const donations = feed?.donations || [];
  const teams = feed?.teams || [];
  const recent = donations.slice(0, 7);
  const donateUrl = `/c/${c.slug}/donate`;
  const [intro, ...rest] = String(org.about_text || "").split(/\n+/);
  const levels = levelsOf(c);
  const level = (key) => levels.find((l) => l.key === key);

  // Sponsor label on a donation card: featured levels use their screen wording ("Sponsored a Yungerman"),
  // others show the level and its full amount ("Parnes Hayom – $180").
  const cardLabel = (d) => {
    if (!d.parnas_type || d.parnas_type === "none") return "";
    const l = level(d.parnas_type);
    if (l?.featured) return sponsorLabel(c, d.parnas_type);
    if (l) return `${l.label} – ${money(l.amount)}`;
    return d.parnas_type === "amudei_hakolel" ? "Amudei Hakolel – $1,500" : sponsorLabel(c, d.parnas_type);
  };
  const cardStyle = (d) => {
    const l = level(d.parnas_type);
    if (l?.featured) return "border-2 border-gold bg-gradient-to-br from-brand via-[#584526] to-[#87652b] text-white shadow-lg";
    if (["amudei_hakolel", "amudei_hakolel_1200", "parnes_hayom"].includes(d.parnas_type)) return "bg-gold/20 border-2 border-gold";
    return "bg-white/10 border border-gold/30";
  };
  const dedication = (d) => d.dedication_type && d.dedication_type !== "none" && d.dedication_message
    ? `${d.dedication_type === "in_honor" ? "In Honor Of: " : d.dedication_type === "in_memory" ? "In Memory Of: " : ""}${d.dedication_message}` : d.parnas_message || "";

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f8f6f3] to-[#ebe7e0] flex flex-col md:flex-row relative overflow-hidden font-sans">
      <div className="absolute top-4 left-4 w-24 h-24 border-l-2 border-t-2 border-gold hidden md:block" />
      <div className="absolute bottom-4 left-4 w-24 h-24 border-l-2 border-b-2 border-gold hidden md:block" />

      {/* Left side */}
      <div className="flex-1 flex flex-col p-6 md:p-10 relative z-10">
        <div className="flex flex-col md:flex-row items-center md:items-start gap-4 md:gap-6 mb-6">
          {org.logo_url && <img src={org.logo_url} alt={org.name} className="h-28 md:h-36 object-contain flex-shrink-0" />}
          <div className="text-center md:text-left flex-1">
            <p className="text-brand text-sm md:text-base leading-relaxed">{intro || c.headline}</p>
            {rest.length > 0 && <p className="text-brand text-sm md:text-base leading-relaxed mt-3 font-bold">{rest.join(" ")}</p>}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4 md:gap-6 mb-6">
          <div className="text-center">
            <p className="text-brand/60 text-xs md:text-sm uppercase tracking-widest mb-1">Goal</p>
            <p className="text-2xl md:text-4xl font-light text-gold">{money(goal)}</p>
          </div>
          <div className="text-center border-x border-gold/30">
            <p className="text-brand/60 text-xs md:text-sm uppercase tracking-widest mb-1">Raised</p>
            <motion.p key={raised} initial={{ scale: 1.05 }} animate={{ scale: 1 }} className="text-2xl md:text-4xl font-light text-brand">{feed ? money(raised) : "—"}</motion.p>
          </div>
          <div className="text-center">
            <p className="text-brand/60 text-xs md:text-sm uppercase tracking-widest mb-1">Donations</p>
            <p className="text-2xl md:text-4xl font-light text-brand">{feed ? feed.donors : "—"}</p>
          </div>
        </div>

        <div className="mb-6">
          <div className="flex justify-between mb-2">
            <span className="text-brand/60 text-sm uppercase tracking-wider">Progress</span>
            <span className="text-lg font-medium text-gold">{feed ? `${pct.toFixed(1)}%` : "—"}</span>
          </div>
          <div className="h-4 bg-brand/10 rounded-full overflow-hidden border border-gold/30">
            <motion.div initial={{ width: 0 }} animate={{ width: `${Math.min(pct, 100)}%` }} transition={{ duration: 1.5, ease: "easeOut" }}
              className="h-full bg-gradient-to-r from-gold to-[#e6c55a] rounded-full relative">
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-pulse" />
            </motion.div>
          </div>
        </div>

        <div className="flex items-center justify-center gap-4 mb-5">
          <div className="h-px flex-1 bg-gradient-to-r from-transparent via-gold/50 to-transparent" />
          <div className="w-2 h-2 rotate-45 bg-gold" />
          <div className="h-px flex-1 bg-gradient-to-r from-transparent via-gold/50 to-transparent" />
        </div>

        {teams.length > 0 ? (
          <section className="mb-5">
            <h2 className="mb-4 text-xl font-semibold text-brand">Fundraising Teams</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {teams.map((t) => {
                const tg = Number(t.goal) > 0, tp = tg ? Math.min(100, (Number(t.raised) / Number(t.goal)) * 100) : 0;
                return (
                  <div key={t.id} className="overflow-hidden rounded-xl border border-gold/30 bg-white shadow-sm">
                    {t.photo_url && <img src={t.photo_url} alt={t.name} loading="lazy" className="aspect-[16/10] w-full object-cover" />}
                    <div className="space-y-2 p-3 text-brand">
                      <h3 className="break-words text-sm font-semibold leading-tight">{t.name}</h3>
                      <p className="text-xs"><strong>{money(t.raised)}</strong> raised{tg ? ` · ${money(t.goal)} goal` : " so far"}</p>
                      {tg && <div className="h-2 rounded-full bg-gold/15 overflow-hidden"><div className="h-full bg-gold" style={{ width: `${tp}%` }} /></div>}
                      <Link to={`${donateUrl}?team=${teamRef(t, teams)}`} className="block w-full rounded-md bg-gold py-1.5 text-center text-xs font-medium text-brand hover:bg-gold/85">Donate to Team</Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : (c.images || []).length > 0 && (
          <div className="hidden md:grid grid-cols-3 gap-3 mb-5">
            {c.images.slice(0, 3).map((src) => (
              <div key={src} className="rounded-lg overflow-hidden shadow-lg border-2 border-gold/20"><img src={src} alt="" className="w-full h-48 object-cover" /></div>
            ))}
          </div>
        )}

        <div className="mt-auto pt-2">
          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col items-center">
              <p className="text-brand text-xs mb-2">To Donate</p>
              <div className="bg-white p-2 rounded-lg"><QRCodeSVG value={`${window.location.origin}${donateUrl}`} size={80} bgColor="#ffffff" fgColor="#1a2d5a" /></div>
            </div>
            <div className="text-center">
              <p className="text-brand font-semibold tracking-wide">{org.legal_name || org.name}</p>
              {org.address && <p className="text-brand/60 text-sm">{org.address}</p>}
              {org.tax_id && <p className="text-brand/60 text-sm">Tax ID: {org.tax_id}</p>}
            </div>
            <div className="w-[96px]" />
          </div>
          <div className="mt-4"><NerBadge /></div>
        </div>
      </div>

      {/* Right side: live donations */}
      <div className="w-full md:w-80 bg-brand p-5 flex flex-col max-h-[60vh] md:max-h-none md:min-h-screen relative">
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-gold via-[#e6c55a] to-gold" />
        <Link to={donateUrl} className="mb-4 flex h-12 w-full items-center justify-center rounded-lg bg-gradient-to-r from-gold to-[#e6c55a] text-base font-medium text-brand shadow-lg hover:opacity-90">
          <Heart className="w-5 h-5 mr-2" /> Make a Donation
        </Link>
        <h2 className="text-lg font-light text-center text-gold uppercase tracking-widest mb-4">Recent Donations</h2>
        <div className="flex-1 overflow-y-auto space-y-3">
          <AnimatePresence mode="popLayout">
            {recent.map((d, i) => {
              const label = cardLabel(d);
              return (
                <motion.div key={d.id} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ delay: i * 0.05 }}
                  className={`backdrop-blur rounded-lg p-3 text-center ${cardStyle(d)}`}>
                  {label && <p className="text-gold text-xs font-semibold mb-0.5 tracking-wide">{label}</p>}
                  <p className={`truncate text-sm font-medium text-white/90 ${d.parnas_type === "parnes_hayom" ? "mx-auto w-fit max-w-full rounded-md border border-gold px-2 py-0.5" : ""}`}>{d.display_name}</p>
                  {d.team_name && <p className="mt-1 break-words text-xs text-white/75">Donated to {d.team_name}</p>}
                  <p className="text-xl font-light text-gold">{money(d.amount)}</p>
                  {dedication(d) && <p className="text-white/50 text-xs italic truncate mt-1">{dedication(d)}</p>}
                </motion.div>
              );
            })}
          </AnimatePresence>
          {donations.length === 0 && <p className="text-center text-white/40 py-8 text-sm">Waiting for donations...</p>}
        </div>
        {donations.length > 7 && (
          <Link to={`/c/${c.slug}/all`} className="mt-4 block w-full rounded-md bg-gold py-2 text-center font-medium text-brand hover:opacity-90">See More Donations</Link>
        )}
        <div className="mt-4 flex justify-center items-center gap-2">
          <div className="w-8 h-px bg-gold/50" /><div className="w-1.5 h-1.5 rotate-45 bg-gold" /><div className="w-8 h-px bg-gold/50" />
        </div>
      </div>
    </div>
  );
}
