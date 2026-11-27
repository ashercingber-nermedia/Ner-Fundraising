// Sponsorship levels (e.g. "Parnes Hayom $180, or 12 × $15") live on each campaign as
// [{ key, label, amount, payments }]. Donations store the key in parnas_type.
const LEGACY = { amudei_hakolel: "Amudei Hakolel", parnes_hayom: "Parnes Hayom", parnes_hashavua: "Parnes Hashavua" };

export function sponsorLabel(campaign, key) {
  if (!key || key === "none") return "";
  const found = (campaign?.sponsorships || []).find((s) => s.key === key);
  return found?.recognition || found?.label || LEGACY[key] || key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export const sponsorKey = (label) =>
  String(label || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "level";

export const levelsOf = (campaign) => (campaign?.sponsorships || []).filter((s) => s && s.key && Number(s.amount) > 0);
// monthly_only: always paid monthly (e.g. "Sponsor a Yungerman, $300 a month for 10 months").
export const monthlyOnly = (s) => !!s?.monthly_only && Number(s?.payments) > 1;
export const perPayment = (s) => Math.round((Number(s.amount) / Math.max(1, Number(s.payments) || 1)) * 100) / 100;

// What the tile says: "$180" (or 12 × $15/mo), or for monthly-only levels "$300/mo" (for 10 months, $3,000 total).
export function tileText(s, money) {
  const per = perPayment(s), fmt = (n) => money(n, n % 1 ? 2 : 0);
  if (monthlyOnly(s)) return { big: `${fmt(per)}/mo`, small: `for ${s.payments} months · ${fmt(Number(s.amount))} total` };
  return { big: fmt(Number(s.amount)), small: Number(s.payments) > 1 ? `or ${s.payments} × ${fmt(per)}/mo` : "" };
}
