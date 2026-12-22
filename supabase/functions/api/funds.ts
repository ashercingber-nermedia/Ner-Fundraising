// Charity-fund cards other than The Donors Fund. Matbia is live-ready; OJC and Pledger plug in here
// (one charge function each) once they send their API instructions.
// This file has no database or Deno calls, so it can be tested on its own (see tests/matbia.test.mjs).

export type FundResult =
  | { outcome: "paid"; reference: string }
  | { outcome: "declined"; message: string } // certain that nothing was charged
  | { outcome: "unknown"; message: string }; // might have been charged: a person has to check

export type MatbiaConfig = { base: string; token: string; orgHandle: string; test: boolean };

export const MATBIA_LIVE = "https://api.matbia.org";
export const MATBIA_SANDBOX = "https://sandbox.api.matbia.org";

// Live needs MATBIA_API_TOKEN (Ner Media's) and the organization's own Matbia API key. We insist on that key rather than
// matching by tax ID, so money can't land in an account nobody checks.
// Sandbox works only for the one organization named in MATBIA_SANDBOX_ORG: a test charge is recorded like a real gift,
// so it must never be possible on a customer's live site.
export function matbiaConfig(org: any, secrets: any, env: (k: string) => string | undefined): MatbiaConfig | null {
  const orgHandle = secrets?.matbia_org_handle;
  if (!orgHandle) return null;
  const sandboxOrg = env("MATBIA_SANDBOX_ORG"), sandboxToken = env("MATBIA_SANDBOX_TOKEN");
  if (sandboxOrg && sandboxOrg === org.slug) {
    return sandboxToken ? { base: MATBIA_SANDBOX, token: sandboxToken, orgHandle, test: true } : null;
  }
  const token = env("MATBIA_API_TOKEN");
  return token ? { base: MATBIA_LIVE, token, orgHandle, test: false } : null;
}

// "12/28", "1228", "12/2028" -> "1228"; null when it is not a date or has passed.
export function cardExpiry(value: unknown, now = new Date()): string | null {
  const m = String(value ?? "").trim().match(/^(\d{1,2})\s*[\/\-]\s*(\d{4}|\d{2})$/) || String(value ?? "").trim().match(/^(\d{2})(\d{4}|\d{2})$/);
  if (!m) return null;
  const month = Number(m[1]), year = Number(m[2].slice(-2));
  if (month < 1 || month > 12) return null;
  if (year * 12 + month < (now.getUTCFullYear() % 100) * 12 + now.getUTCMonth()) return null; // a month's grace for time zones
  return String(month).padStart(2, "0") + String(year).padStart(2, "0");
}

const FREQUENCY: Record<string, number> = { month: 4, year: 5 }; // Matbia has no quarterly schedule
export const matbiaCanRepeat = (interval: string) => interval in FREQUENCY;

// Answers that mean Matbia turned the charge away. Anything else that isn't "Success" is treated as unknown.
const REJECTED = /invalid card|invalid expiration|card expired|insufficient|unauthorized|not in a correct format/i;

export async function chargeMatbia(
  cfg: MatbiaConfig,
  c: { id: string; cardNumber: string; exp: string; cents: number; note: string; interval?: string | null; count?: number | null },
  doFetch: typeof fetch = fetch,
): Promise<FundResult> {
  const repeating = !!c.interval && Number(c.count) > 1;
  if (repeating && !matbiaCanRepeat(c.interval!)) return { outcome: "declined", message: "Matbia supports monthly or yearly payments only" };
  const body: any = {
    orgUserHandle: cfg.orgHandle, orgTaxId: null, orgName: null, orgEmail: null,
    cardNum: c.cardNumber, exp: c.exp, note: c.note,
    externalTransactionId: c.id, allowDuplicates: false, // the same donation can never be charged twice
  };
  if (repeating) Object.assign(body, { amountPerPayment: c.cents / 100, scheduleStartDate: new Date().toISOString(), count: Number(c.count), frequency: FREQUENCY[c.interval!] });
  else Object.assign(body, { amount: c.cents / 100, transDate: new Date().toISOString() });
  let r: any;
  try {
    const res = await doFetch(`${cfg.base}/v1/Matbia/${repeating ? "Schedule" : "Charge"}`, {
      method: "POST",
      headers: { Authorization: cfg.token, "Content-Type": "application/json-patch+json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(100000),
    });
    r = await res.json();
  } catch (e) {
    return { outcome: "unknown", message: (e as Error).message };
  }
  const error = String(r?.error || "");
  if (r?.status === "Success") return { outcome: "paid", reference: String(r.referenceId || "") };
  if (r?.status === "Declined" || REJECTED.test(error)) {
    if (/unauthorized/i.test(error)) return { outcome: "declined", message: "Matbia is not connected correctly. Please use another payment method and let the office know." };
    if (/insufficient/i.test(error)) return { outcome: "declined", message: "There isn't enough money in this Matbia account for this donation." };
    if (/invalid card/i.test(error)) return { outcome: "declined", message: "Matbia didn't recognize this card. Please check the number and expiration date." };
    return { outcome: "declined", message: error ? `Matbia: ${error}` : "Matbia declined this card" };
  }
  return { outcome: "unknown", message: error || "No clear answer" };
}
