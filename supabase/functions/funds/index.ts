// Matbia and OJC card payments, kept apart from `api` so Stripe and Donors Fund payments never depend on this code.
// The donation itself is created by `api` (start_donation); this charges the card and completes it.
// Deployed with JWT checks off, like `api`: donors aren't signed in, and settings check for an admin here.
import { clean, completeDonation, db, fail, findDonation, getOrg, getSecrets, HttpError, isUuid, perChargeCents } from "../api/core.ts";
import { cardExpiry, chargeMatbia, chargeOjc, type FundResult, matbiaCanRepeat, matbiaConfig, ojcConfig } from "./charge.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const env = (k: string) => Deno.env.get(k);
const NAMES: Record<string, string> = { matbia: "Matbia", ojc: "OJC" };

async function requireAdmin(req: Request, orgId: unknown) {
  if (!isUuid(orgId)) fail(400, "Missing organization");
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const user = token.split(".").length === 3 ? (await db.auth.getUser(token)).data?.user : null;
  if (!user) return fail(401, "Please sign in");
  const [{ data: p }, { data: m }] = await Promise.all([
    db.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle(),
    db.from("org_members").select("user_id").eq("user_id", user.id).eq("org_id", orgId).maybeSingle(),
  ]);
  if (!p && !m) fail(403, "Admin access required");
}

async function pay(b: any) {
  const fund = String(b.method), name = NAMES[fund];
  if (!Object.hasOwn(NAMES, fund)) fail(400, "Unknown payment method");
  if (!isUuid(b.donation_id)) fail(400, "Missing donation");
  const d = await findDonation(b.donation_id);
  if (!d) fail(404, "Donation not found");
  if (d.status !== "pending" || d.ticket_number) fail(400, "This donation is not waiting for payment");
  if (d.awaiting_spin || d.kind === "membership") fail(400, "This is paid by credit or debit card only");
  const org = await getOrg(d.org_id), secrets = await getSecrets(org.id);
  const matbia = fund === "matbia" ? matbiaConfig(org, secrets, env) : null;
  const ojc = fund === "ojc" ? ojcConfig(org, secrets, env) : null;
  const cfg = matbia || ojc;
  if (!org[`${fund}_enabled`] || !cfg) return fail(400, `${name} is not set up for this organization`);

  const cardNumber = clean(b.fund_card, 40).replace(/\D/g, ""), exp = cardExpiry(b.fund_exp);
  if (cardNumber.length !== 16) fail(400, `Please enter the full 16-digit ${name} card number`);
  if (!exp) return fail(400, "Please enter the card's expiration date as MM/YY");
  const repeating = d.kind === "pledge" && Number(d.recurring_count) > 1;
  if (repeating && ojc) fail(400, "OJC cards can be used for one-time gifts only. Please pick One time, or use another payment method.");
  if (repeating && !matbiaCanRepeat(d.recurring_interval)) fail(400, "Matbia supports monthly or yearly payments. Please pick one of those, or give once.");

  // Claim it first: one donation, one attempt. A second click or a repeat request never reaches the fund.
  const { data: claimed, error } = await db.from("donations").update({ donation_source: fund })
    .eq("id", d.id).eq("status", "pending").not("donation_source", "in", "(matbia,ojc)").select("id");
  if (error) throw error;
  if (!claimed?.length) fail(409, `This payment was already sent to ${name}. Please check with the office before trying again so you are not charged twice.`);

  const charge = { id: d.id, cardNumber, exp, cents: perChargeCents(d) };
  const r: FundResult = matbia
    ? await chargeMatbia(matbia, {
      ...charge, note: `${org.name} ${org.receipt_prefix}-${d.id.slice(0, 8)}`.slice(0, 100),
      interval: repeating ? d.recurring_interval : null, count: repeating ? d.recurring_count : null,
    })
    : await chargeOjc(ojc!, charge);
  if (r.outcome === "paid") {
    const notes = `${cfg.test ? "TEST " : ""}${name} confirmation ${r.reference}`.trim();
    if (!(await completeDonation(d.id, { notes }))) console.error("[funds] charged but not marked paid:", d.id, notes);
    return { success: true, confirmationNumber: r.reference };
  }
  if (r.outcome === "declined") {
    await db.from("donations").update({ status: "cancelled" }).eq("id", d.id).eq("status", "pending");
    return fail(400, r.message);
  }
  await db.from("donations").update({ notes: `${name} did not give a clear answer. Check the ${name} portal before retrying or marking this paid.` })
    .eq("id", d.id).eq("status", "pending");
  console.error(`[${fund}] unclear answer for ${d.id}:`, r.message);
  return fail(504, `${name} did not confirm this payment. Please check with the office before trying again so you are not charged twice.`);
}

// What Settings shows. Keys themselves are never sent back.
async function status(b: any, req: Request) {
  await requireAdmin(req, b.org_id);
  const org = await getOrg(b.org_id), s = await getSecrets(org.id);
  return {
    matbia: { key: !!s.matbia_org_handle, on: org.matbia_enabled, platform_ready: !!matbiaConfig(org, { matbia_org_handle: "x" }, env), test: env("MATBIA_SANDBOX_ORG") === org.slug },
    ojc: { key: !!s.ojc_org_key, on: org.ojc_enabled, platform_ready: !!ojcConfig(org, { ojc_org_key: "x" }, env), test: env("OJC_SANDBOX_ORG") === org.slug },
  };
}

async function save(b: any, req: Request) {
  await requireAdmin(req, b.org_id);
  const v = b.values || {};
  for (const [field, fn, arg] of [["matbia_org_handle", "set_org_matbia", "p_handle"], ["ojc_org_key", "set_org_ojc", "p_key"]]) {
    const value = clean(v[field], 300);
    if (!value) continue;
    const { error } = await db.rpc(fn, { p_org: b.org_id, [arg]: value });
    if (error) throw error;
  }
  const org = await getOrg(b.org_id), s = await getSecrets(org.id), patch: Record<string, boolean> = {};
  if ("matbia_on" in v) {
    if (v.matbia_on && !matbiaConfig(org, s, env)) fail(400, "Matbia can't be switched on yet: it needs your Matbia key and Ner Media's Matbia approval");
    patch.matbia_enabled = !!v.matbia_on;
  }
  if ("ojc_on" in v) {
    if (v.ojc_on && !ojcConfig(org, s, env)) fail(400, "OJC can't be switched on yet: it needs your OJC key and Ner Media's OJC login");
    patch.ojc_enabled = !!v.ojc_on;
  }
  if (Object.keys(patch).length) {
    const { error } = await db.from("organizations").update(patch).eq("id", org.id);
    if (error) throw error;
  }
  return { success: true };
}

const actions: Record<string, (b: any, req: Request) => Promise<unknown>> = { pay, status, save };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action);
    if (!Object.hasOwn(actions, action)) fail(400, "Unknown action");
    return json(await actions[action](body, req));
  } catch (e) {
    const code = e instanceof HttpError ? e.status : 500;
    if (code === 500) console.error("[funds]", (e as Error).message);
    return json({ error: code === 500 ? "Something went wrong. Please check with the office before trying again." : (e as Error).message }, code);
  }
});
