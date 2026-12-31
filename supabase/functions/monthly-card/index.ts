// Monthly card gift from a chosen date, set up by an admin from the dashboard. Kept apart from `api` on purpose.
//   POST (admin)  -> a Stripe page that only saves the card.
//   GET  (Stripe sends the person back here) -> starts the monthly charges on the chosen date, then "thank you".
// Each charge is recorded by the existing webhook in `api`, like any other monthly gift. Deployed with JWT checks off.
import { createClient } from "npm:@supabase/supabase-js@2";
import Stripe from "npm:stripe@17.5.0";

const env = (k: string) => Deno.env.get(k) || "";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
const DOMAIN = (env("PLATFORM_DOMAIN") || "nermediagroup.com").toLowerCase();
const SELF = `${env("SUPABASE_URL")}/functions/v1/monthly-card`;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
class Problem extends Error { constructor(message: string, public status = 400) { super(message); } }
const fail = (message: string, status = 400): never => { throw new Problem(message, status); };
const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const noon = (day: string) => Date.parse(`${day}T17:00:00Z`); // midday in New York

async function row(table: string, id: string) {
  const { data } = await db.from(table).select("*").eq("id", id).maybeSingle();
  return data ?? fail("Not found", 404);
}
async function stripeFor(org: any) {
  if (org.stripe_own_keys) {
    const { data } = await db.rpc("get_org_secrets", { p_org: org.id });
    if (!data?.stripe_secret_key) fail("Card payments are not set up yet");
    return { stripe: new Stripe(data.stripe_secret_key), opts: undefined as any };
  }
  if (!org.stripe_account_id || !org.stripe_charges_enabled || !env("STRIPE_PLATFORM_SECRET_KEY")) fail("Card payments are not set up yet");
  return { stripe: new Stripe(env("STRIPE_PLATFORM_SECRET_KEY")), opts: { stripeAccount: org.stripe_account_id } as any };
}
async function requireAdmin(req: Request, orgId: string) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const user = token.split(".").length === 3 ? (await db.auth.getUser(token)).data?.user : null;
  if (!user) fail("Please sign in", 401);
  const [{ data: p }, { data: m }] = await Promise.all([
    db.from("platform_admins").select("user_id").eq("user_id", user!.id).maybeSingle(),
    db.from("org_members").select("user_id").eq("user_id", user!.id).eq("org_id", orgId).maybeSingle(),
  ]);
  if (!p && !m) fail("Admin access required", 403);
}
const home = (org: any, value: unknown) => {
  try {
    const u = new URL(String(value));
    if (u.protocol === "https:" && (u.hostname === `${org.slug}.${DOMAIN}` || u.hostname === `give.${DOMAIN}` || (org.domains || []).includes(u.hostname))) return u.origin;
  } catch { /* fall through */ }
  return `https://${org.slug}.${DOMAIN}`;
};

async function create(b: any, req: Request) {
  const campaign = await row("campaigns", clean(b.campaign_id, 40));
  await requireAdmin(req, campaign.org_id);
  const org = await row("organizations", campaign.org_id);
  if (org.status !== "active" || !campaign.is_active || campaign.type !== "regular") fail("Pick an open campaign");
  const name = clean(b.donor_name, 120), email = clean(b.email, 320);
  const each = Math.round(Number(b.amount) * 100) / 100, months = Math.floor(Number(b.months));
  const first = clean(b.first_charge, 10), at = noon(first);
  if (!name) fail("Please enter the donor's name");
  if (email && !/^\S+@\S+\.\S+$/.test(email)) fail("Please enter a valid email");
  if (!(each >= 1) || each > 100_000) fail("Please enter the monthly amount");
  if (!(months >= 2 && months <= 120)) fail("Please enter how many months (2 or more)");
  if (!(at > Date.now() + 3600_000 && at < Date.now() + 700 * 86400_000)) fail("Pick a first charge date in the future");
  const { stripe, opts } = await stripeFor(org);

  const { data: d, error } = await db.from("donations").insert({
    org_id: org.id, campaign_id: campaign.id, donor_name: name, display_name: name, email, phone: clean(b.phone, 40),
    amount: Math.round(each * months * 100) / 100, kind: "pledge", is_recurring: true, recurring_interval: "month", recurring_count: months,
    donation_type: "credit_card", donation_source: "credit_card", status: "pending",
  }).select("*").single();
  if (error) throw error;
  const metadata = {
    donation_id: d.id, original_donation_id: d.id, org_id: org.id, donor_name: name, donor_email: email,
    kind: "pledge", is_recurring: "true", recurring_months: String(months), recurring_interval: "month", first_charge: first,
  };
  const day = new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  const session = await stripe.checkout.sessions.create({
    mode: "setup", payment_method_types: ["card"], customer_creation: "always",
    customer_email: email || undefined, metadata, setup_intent_data: { metadata },
    custom_text: { submit: { message: `Your card is saved today. $${each.toFixed(2)} a month to ${org.name}, ${months} payments, the first on ${day}.` } },
    success_url: `${SELF}?d=${d.id}&back=${encodeURIComponent(home(org, b.success_url))}&s={CHECKOUT_SESSION_ID}`,
    cancel_url: home(org, b.success_url),
  }, opts);
  await db.from("donations").update({ stripe_checkout_session_id: session.id }).eq("id", d.id);
  return { url: session.url };
}

// Safe to open twice: Stripe's idempotency keys stop a second subscription.
async function activate(url: URL) {
  const d = await row("donations", clean(url.searchParams.get("d"), 40));
  const org = await row("organizations", d.org_id);
  const done = Response.redirect(`${home(org, url.searchParams.get("back"))}/thank-you`, 303);
  if (d.stripe_subscription_id) return done;
  const { stripe, opts } = await stripeFor(org);
  const session: any = await stripe.checkout.sessions.retrieve(clean(url.searchParams.get("s"), 100), { expand: ["setup_intent"] }, opts);
  const card = session.setup_intent?.payment_method;
  if (session.metadata?.donation_id !== d.id || session.status !== "complete" || !session.customer || !card) fail("The card was not saved");
  const first = new Date(Math.max(noon(session.metadata.first_charge), session.created * 1000 + 3600_000));
  const end = new Date(first);
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + Number(d.recurring_count));
  end.setUTCDate(Math.min(first.getUTCDate(), new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()));
  const product = await stripe.products.create({ name: `Recurring donation to ${org.name}` }, { ...opts, idempotencyKey: `dated-product-${d.id}` });
  const sub = await stripe.subscriptions.create({
    customer: session.customer, default_payment_method: card,
    items: [{ price_data: { currency: "usd", product: product.id, unit_amount: Math.round(Number(d.amount) / Number(d.recurring_count) * 100), recurring: { interval: "month" } } }],
    trial_end: Math.floor(first.getTime() / 1000), // nothing is charged before this date
    cancel_at: Math.floor(end.getTime() / 1000), proration_behavior: "none",
    metadata: session.metadata,
  }, { ...opts, idempotencyKey: `dated-sub-${d.id}` });
  const { error } = await db.from("donations").update({
    status: "completed", receipt_sent: true, stripe_subscription_id: sub.id, notes: `Monthly card, first charge ${session.metadata.first_charge}`,
  }).eq("id", d.id);
  if (error) throw error;
  return done;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (req.method === "GET") return await activate(new URL(req.url));
    return json(await create(await req.json().catch(() => ({})), req));
  } catch (e) {
    const status = e instanceof Problem ? e.status : 500;
    if (status === 500) console.error("[monthly-card]", (e as Error).message);
    return json({ error: (e as Error).message || "Something went wrong" }, status);
  }
});
