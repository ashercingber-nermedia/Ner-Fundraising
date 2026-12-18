// Card reader setup for an organization's admins.
//   { org_id }                -> readers in the organization's Stripe account + the linked one
//   { org_id, code, label? }  -> pair a reader with the code it shows (Settings → Generate pairing code)
//   { org_id, reader_id }     -> link a reader that is already in the account
// Kept separate from the main `api` function so it can be deployed on its own.
import { createClient } from "npm:@supabase/supabase-js@2";
import Stripe from "npm:stripe@17.5.0";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const fail = (status: number, message: string): never => { throw new HttpError(status, message); };
const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function requireAdmin(req: Request, orgId: string) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data } = token.split(".").length === 3 ? await db.auth.getUser(token) : { data: null };
  const user = data?.user ?? fail(401, "Please sign in");
  const [{ data: p }, { data: m }] = await Promise.all([
    db.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle(),
    db.from("org_members").select("user_id").eq("user_id", user.id).eq("org_id", orgId).maybeSingle(),
  ]);
  if (!p && !m) fail(403, "Admin access required");
}

async function stripeFor(org: any, s: any) {
  if (org.stripe_own_keys) {
    if (!s.stripe_secret_key) fail(400, "Add the Stripe keys first");
    return { stripe: new Stripe(s.stripe_secret_key), opts: undefined as any };
  }
  if (org.stripe_account_id && org.stripe_charges_enabled) {
    const key = Deno.env.get("STRIPE_PLATFORM_SECRET_KEY") ?? fail(400, "The platform Stripe account is not configured yet");
    return { stripe: new Stripe(key), opts: { stripeAccount: org.stripe_account_id } as any };
  }
  return fail(400, "Card payments are not set up for this organization yet");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json().catch(() => ({}));
    if (!UUID.test(String(b.org_id))) fail(400, "Missing organization");
    await requireAdmin(req, b.org_id);
    const { data: org } = await db.from("organizations").select("*").eq("id", b.org_id).maybeSingle();
    if (!org) fail(404, "Organization not found");
    const { data: s, error } = await db.rpc("get_org_secrets", { p_org: org.id });
    if (error) throw error;
    const { stripe, opts } = await stripeFor(org, s || {});

    const list = async () => {
      const out: any[] = [];
      for await (const r of stripe.terminal.readers.list({ limit: 100 }, opts)) {
        out.push({ id: r.id, label: r.label || r.device_type, status: r.status, device: r.device_type });
      }
      return out;
    };

    let readerId = clean(b.reader_id, 60);
    const code = clean(b.code, 60).toLowerCase().replace(/\s+/g, "-");
    if (!readerId && !code) return json({ readers: await list(), current: s?.stripe_reader_id || null });

    if (code) {
      // Stripe files every reader under a location (an address): use the first one, or make one from the organization's address.
      let locationId: string | null = null;
      for await (const l of stripe.terminal.locations.list({ limit: 1 }, opts)) { locationId = l.id; break; }
      if (!locationId) {
        const m = String(org.address || "").match(/^\s*(.+?),\s*([^,]+?),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)\s*$/);
        if (!m) fail(400, "Add the organization's address in Settings first, like: 13 King David Dr, Lakewood, NJ 08701");
        const loc = await stripe.terminal.locations.create({
          display_name: String(org.name).slice(0, 100),
          address: { line1: m![1], city: m![2], state: m![3].toUpperCase(), postal_code: m![4], country: "US" },
        }, opts);
        locationId = loc.id;
      }
      try {
        const reader: any = await stripe.terminal.readers.create({
          registration_code: code,
          location: locationId!,
          label: (clean(b.label, 60) || `${org.name} reader`).slice(0, 60),
        }, opts);
        readerId = reader.id;
      } catch (e) {
        const msg = (e as Error).message || "";
        if (/already|registered|in use/i.test(msg)) {
          fail(400, "This reader is still registered to another Stripe account. Delete it there first (Stripe → Terminal → Readers → the reader → Delete), then make a new pairing code on the reader.");
        }
        fail(400, /code|invalid|expired/i.test(msg)
          ? "That pairing code didn't work. On the reader, make a new code and enter it right away; codes expire after a few minutes."
          : msg);
      }
    } else {
      await stripe.terminal.readers.retrieve(readerId, undefined, opts).catch(() => fail(400, "That reader isn't in this Stripe account"));
    }

    const { error: e1 } = await db.rpc("set_org_secrets", { p_org: org.id, p: { stripe_reader_id: readerId } });
    if (e1) throw e1;
    await db.from("organizations").update({ card_reader_enabled: true }).eq("id", org.id);
    return json({ success: true, reader_id: readerId, readers: await list(), current: readerId });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error("[reader-setup]", (e as Error).message);
    return json({ error: (e as Error).message || "Something went wrong" }, status);
  }
});
