import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowRight, Loader2 } from "lucide-react";
import QuietPage from "@/components/QuietPage";
import { Spinner, useCampaigns, useOrg } from "@/lib/org";
import { ojcPage } from "@/lib/ojc-page";
import { api, money, supabase } from "@/lib/supabase";
import { findTeam } from "@/pages/PublicPages";

// After archiving, the main address is this one small page: amount, name, how to pay. There is no second form.
// Arriving from a team's link (/?team=...) looks the same; the gift is just saved with the team's name.
async function creditTeam(orgId, ref, donationId) {
  try {
    const team = await findTeam(orgId, ref);
    if (team) await supabase.rpc("credit_team", { p_donation: donationId, p_team: team.id });
  } catch (e) { console.error("[credit_team]", e); }
}
const atMost = (ms, job) => Promise.race([job, new Promise((done) => setTimeout(done, ms))]);

export default function SupportPage() {
  const teamRef = useSearchParams()[0].get("team");
  const { org } = useOrg();
  const { support, isLoading } = useCampaigns();
  const [f, setF] = useState({ amount: "", name: "", email: "", card: "", code: "" });
  const [way, setWay] = useState("card");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Coming back from Stripe with the browser's Back button can show the page as it was, still waiting
  useEffect(() => {
    const shown = (e) => { if (e.persisted) setBusy(false); };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, []);
  if (isLoading) return <Spinner />;
  if (!support) return <QuietPage />;

  const ojcLink = ojcPage(org); // OJC gifts taken on OJC's own page, where the donor enters the amount
  const ways = [["card", "Card"], org.donors_fund_enabled && ["daf", "Donors Fund"], org.matbia_enabled && ["matbia", "Matbia"], org.ojc_enabled && ["ojc", "OJC"], ojcLink && ["ojc_page", "OJC"]].filter(Boolean);
  const fund = way === "matbia" || way === "ojc"; // paid with a card number and expiration date
  const text = f.amount.replace(/[$,\s]/g, "");
  const amount = /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : 0;
  const input = (key, label, more = {}) => (
    <input aria-label={label} placeholder={label} value={f[key]} aria-describedby="support-error" {...more} onChange={(e) => { setF({ ...f, [key]: e.target.value }); setError(""); }} />
  );
  const pick = (w) => { setWay(w); setF({ ...f, card: "", code: "" }); setError(""); };

  const give = async (e) => {
    e.preventDefault();
    if (way === "ojc_page" || busy) return;
    if (!(amount >= 1)) return setError("Please enter an amount.");
    if (!f.name.trim()) return setError("Please enter your name.");
    if (way !== "card" && (!f.card.trim() || !f.code.trim())) return setError("Please enter your card details.");
    setBusy(true); setError("");
    try {
      const d = await api("start_donation", { campaign_id: support.id, donor_name: f.name, email: f.email.trim(), amount, frequency: "one_time" });
      if (teamRef) await atMost(4000, creditTeam(org.id, teamRef, d.donation_id)); // never holds up or stops the gift
      const thanks = `${window.location.origin}/thank-you?c=${support.slug}`;
      if (way === "card") {
        const r = await api("pay", { donation_id: d.donation_id, method: "card", success_url: thanks, cancel_url: `${window.location.origin}/${teamRef ? `?team=${encodeURIComponent(teamRef)}` : ""}` });
        window.location.href = r.url;
      } else {
        await api("pay", { donation_id: d.donation_id, method: way, ...(fund ? { fund_card: f.card, fund_exp: f.code } : { daf_donor: f.card, daf_authorization: f.code }) }, fund ? "funds" : "api");
        window.location.href = thanks;
      }
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <QuietPage>
      <form onSubmit={give} noValidate>
        <h1>Yes, I would like to support {org.name}</h1>
        {ways.length > 1 && (
          <div className="support-ways" role="group" aria-label="Donate by">
            {ways.map(([w, label]) => <button key={w} type="button" aria-pressed={way === w} disabled={busy} onClick={() => pick(w)}>{label}</button>)}
          </div>
        )}
        {way === "ojc_page" ? (
          <>
            <p className="support-note">You’ll give on OJC’s own secure page, made out to <strong>{ojcLink.payee}</strong>. Please write <strong>{org.name}</strong> under “In Honor Of” so we know what your gift is for.</p>
            <a className="ner-btn gold" href={ojcLink.url} target="_blank" rel="noopener noreferrer">Continue to OJC <ArrowRight size={15} /></a>
          </>
        ) : (
          <>
            <div className="support-amount"><span aria-hidden="true">$</span>{input("amount", "Amount", { inputMode: "decimal", autoComplete: "off" })}</div>
            {input("name", "Your name", { autoComplete: "name", maxLength: 120 })}
            {input("email", "Email for receipt (optional)", { type: "email", autoComplete: "email" })}
            {way !== "card" && (
              <div className="support-pair">
                {input("card", "Card number", { inputMode: "numeric", autoComplete: "off", maxLength: 40 })}
                {input("code", fund ? "MM/YY" : "CVV/PIN", { type: fund ? "text" : "password", autoComplete: "off", maxLength: 20 })}
              </div>
            )}
            <button type="submit" className="ner-btn gold" disabled={busy}>{busy ? <Loader2 size={17} className="animate-spin" /> : `Donate${amount >= 1 ? ` ${money(amount, amount % 1 ? 2 : 0)}` : ""}`}</button>
          </>
        )}
        <p id="support-error" role="alert">{error}</p>
      </form>
    </QuietPage>
  );
}
