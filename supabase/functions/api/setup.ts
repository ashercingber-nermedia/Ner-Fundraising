// Automatic Stripe setup for organizations that bring their own Stripe account, and a one-time
// catch-up that brings old payments (made before the site moved here) in line with Stripe.
import { completeDonation, db, getSecrets, perChargeCents, pledgeCancelAt, stripeFor } from "./core.ts";
import { recordRenewal } from "./webhook.ts";

export const WEBHOOK_EVENTS: any[] = [
  "checkout.session.completed", "payment_intent.succeeded", "invoice.payment_succeeded", "customer.subscription.deleted",
];
export const webhookUrl = (org: any) => `${Deno.env.get("SUPABASE_URL")}/functions/v1/api/stripe-webhook?org=${org.slug}`;

// Points the organization's own Stripe account at this site (webhook) and picks up its card reader.
// Safe to run again: an existing endpoint is kept if we hold its signing secret.
export async function autoSetupStripe(org: any) {
  if (!org.stripe_own_keys) return { webhook: "not needed (Stripe Connect)" };
  const s = await getSecrets(org.id);
  const { stripe } = await stripeFor(org, s);
  const url = webhookUrl(org);
  const out: Record<string, unknown> = {};

  const endpoints: any[] = [];
  for await (const e of stripe.webhookEndpoints.list({ limit: 100 })) endpoints.push(e);
  const mine = endpoints.filter((e) => e.url === url);
  if (mine.length && s.stripe_webhook_secret) {
    const e = mine[0];
    const missing = WEBHOOK_EVENTS.filter((ev) => !e.enabled_events.includes(ev) && !e.enabled_events.includes("*"));
    if (missing.length || e.status !== "enabled") {
      await stripe.webhookEndpoints.update(e.id, { enabled_events: Array.from(new Set([...e.enabled_events, ...WEBHOOK_EVENTS])), disabled: false });
    }
    out.webhook = "already set up";
  } else {
    // The signing secret is only shown when an endpoint is created, so replace any copy we can't verify.
    for (const e of mine) await stripe.webhookEndpoints.del(e.id);
    const created = await stripe.webhookEndpoints.create({
      url, enabled_events: WEBHOOK_EVENTS, description: "Ner Media fundraising site",
    });
    await db.rpc("set_org_secrets", { p_org: org.id, p: { stripe_webhook_secret: created.secret } });
    out.webhook = "created";
  }
  out.other_webhooks = endpoints.filter((e) => e.url !== url && e.status === "enabled").map((e) => e.url);

  // Card reader: use it automatically when the account has exactly one (or one online).
  if (!s.stripe_reader_id) {
    try {
      const readers: any[] = [];
      for await (const r of stripe.terminal.readers.list({ limit: 100 })) readers.push(r);
      const online = readers.filter((r) => r.status === "online");
      const pick = readers.length === 1 ? readers[0] : online.length === 1 ? online[0] : null;
      if (pick) {
        await db.rpc("set_org_secrets", { p_org: org.id, p: { stripe_reader_id: pick.id } });
        await db.from("organizations").update({ card_reader_enabled: true }).eq("id", org.id);
      }
      out.readers = readers.map((r) => ({ id: r.id, label: r.label, status: r.status, device: r.device_type }));
      out.reader = pick ? pick.id : readers.length ? "several found; pick one in Settings" : "none on this account";
    } catch (e) {
      out.reader = `could not list readers: ${(e as Error).message}`;
    }
  } else {
    out.reader = "already set";
  }
  return out;
}

// Brings donations that were made before the move in line with what Stripe actually charged:
//  - card donations still "pending" whose checkout was in fact paid are completed (no receipt, the old site sent one),
//  - abandoned checkouts are marked cancelled,
//  - subscriptions are linked, pledges get the right end date, and past monthly charges are recorded.
export async function reconcileStripe(org: any) {
  const { stripe, opts } = await stripeFor(org);
  const report = { completed: 0, cancelled: 0, linked: 0, renewals: 0, end_dates_fixed: 0, amounts_fixed: 0, unmatched: 0 };

  const { data: rows } = await db.from("donations").select("*").eq("org_id", org.id).eq("donation_source", "credit_card")
    .eq("is_recurring_renewal", false).is("stripe_payment_intent_id", null).not("legacy_id", "is", null);
  const legacy = (rows || []).filter((d: any) => d.status !== "cancelled");
  if (legacy.length) {
    const since = Math.floor(Math.min(...legacy.map((d: any) => new Date(d.created_at).getTime())) / 1000) - 86400;
    const sessions = new Map<string, any>();
    for await (const s of stripe.checkout.sessions.list({ created: { gte: since }, limit: 100 }, opts)) {
      const id = s.metadata?.donation_id;
      if (!id) continue;
      // Prefer a paid session if a donation had more than one attempt
      if (!sessions.has(id) || s.payment_status === "paid") sessions.set(id, s);
    }
    for (const d of legacy) {
      const s = sessions.get(d.legacy_id);
      if (!s) { if (d.status === "pending") report.unmatched++; continue; }
      const pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id;
      const sub = typeof s.subscription === "string" ? s.subscription : s.subscription?.id;
      const paid = s.payment_status === "paid" || (s.mode === "subscription" && s.status === "complete");
      if (paid) {
        // What was really charged decides the amount (the old site sometimes stored the monthly amount, sometimes the total).
        const per = Number(s.amount_total) || 0;
        const patch: Record<string, unknown> = { stripe_checkout_session_id: s.id, ...(pi ? { stripe_payment_intent_id: pi } : {}), ...(sub ? { stripe_subscription_id: sub } : {}) };
        if (per > 0 && per !== perChargeCents(d)) {
          const count = sub ? Number(d.recurring_count) || 1 : 1;
          Object.assign(patch, sub ? { amount: (per * count) / 100, kind: count > 1 ? "pledge" : d.kind } : { amount: per / 100, kind: "one_time", is_recurring: false, recurring_count: null, recurring_interval: null });
          report.amounts_fixed++;
        }
        if (d.status === "pending") {
          await db.from("donations").update(patch).eq("id", d.id);
          await completeDonation(d.id);
          report.completed++;
        } else {
          await db.from("donations").update(patch).eq("id", d.id);
          report.linked++;
        }
      } else if (d.status === "pending" && s.status === "expired") {
        await db.from("donations").update({ status: "cancelled", stripe_checkout_session_id: s.id, notes: "Checkout was not completed" }).eq("id", d.id).eq("status", "pending");
        report.cancelled++;
      }
    }
  }

  // Subscriptions: right end date for pledges, and every past monthly charge recorded.
  const { data: subs } = await db.from("donations").select("*").eq("org_id", org.id).eq("status", "completed")
    .eq("is_recurring_renewal", false).not("stripe_subscription_id", "is", null);
  for (const d of subs || []) {
    try {
      const s = await stripe.subscriptions.retrieve(d.stripe_subscription_id, undefined, opts);
      // Only plans started on the old site's checkout page (all payments on the subscription); plans started elsewhere end on their own date.
      if (d.legacy_id && d.stripe_checkout_session_id && d.kind === "pledge" && Number(d.recurring_count) > 1 && s.status !== "canceled") {
        // Counted from the first billing date (the anchor), so a monthly plan of N payments ends after the Nth.
        const want = pledgeCancelAt(new Date((s.billing_cycle_anchor || s.start_date) * 1000), Number(d.recurring_count), d.recurring_interval);
        if (!s.cancel_at || Math.abs(s.cancel_at - want) > 2 * 86400) {
          await stripe.subscriptions.update(s.id, { cancel_at: want, proration_behavior: "none" }, opts);
          report.end_dates_fixed++;
        }
      }
      for await (const inv of stripe.invoices.list({ subscription: s.id, status: "paid", limit: 100 }, opts)) {
        if (await recordRenewal(org, stripe, opts, inv, { receipt: false })) report.renewals++;
      }
    } catch (e) {
      console.error("[reconcile] subscription", d.stripe_subscription_id, (e as Error).message);
    }
  }
  return report;
}
