// Billing for Ner Screens: invoices, card and Zelle payments, expenses and customer Wi-Fi forms.
// Called by nermediagroup.com (staff Billing tab, /pay/<token>, /wifi/<token>) and by the Gmail Zelle script.
// Card payments go to Ner Media's own Stripe account, with no fee added for the customer.
import { createClient } from "npm:@supabase/supabase-js@2";
import Stripe from "npm:stripe@17.5.0";
import { SCREENS_KEY, SCREENS_URL } from "./screens.ts";

const SITE = "https://nermediagroup.com";
const ZELLE_TO = "ashercingber@gmail.com";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

class Bad extends Error { constructor(msg: string, public status = 400) { super(msg); } }

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const stripe = () => new Stripe(Deno.env.get("STRIPE_PLATFORM_SECRET_KEY")!);

async function run<T>(q: PromiseLike<{ data: T; error: any }>): Promise<T> {
  const { data, error } = await q;
  if (error) { console.error(error.message); throw new Bad("Something went wrong saving that", 500); }
  return data;
}

async function isNerStaff(token: string) {
  const r = await fetch(`${SCREENS_URL}/rest/v1/rpc/is_platform_admin`, {
    method: "POST",
    headers: { apikey: SCREENS_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: "{}",
  });
  return r.ok && (await r.json()) === true;
}

const str = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const money = (c: number) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
const code = (i: { number: number }) => `NM-${i.number}`;

// Invoices and payments come from billing@, installs and Wi-Fi from service@. Both forward to the owner.
const BILLING = "billing@nermediagroup.com", SERVICE = "service@nermediagroup.com";

async function email(to: string, subject: string, html: string, from = BILLING) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) throw new Bad("Email sending is not set up", 500);
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `Ner Media <${from}>`, reply_to: from, to: [to], subject, html }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) { console.error(await r.text()); throw new Bad("The email didn't send", 502); }
}
const button = (href: string, label: string) =>
  `<p><a href="${href}" style="display:inline-block;background:#1a2d5a;color:#fff;padding:12px 26px;text-decoration:none;font-weight:bold">${label}</a></p>`;
const notify = (subject: string, html: string, from = BILLING) => email(ZELLE_TO, subject, html, from).catch((e) => console.error(e.message));

const when = (iso: string) => new Date(iso).toLocaleString("en-US", {
  timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit",
});
const dateOrNull = (v: unknown) => (v && !isNaN(Date.parse(String(v))) ? new Date(String(v)).toISOString() : null);

/** Emails the owner once if an install is within a day and the Wi-Fi code still isn't in. */
async function remindWifi() {
  const now = Date.now();
  const rows = await run(db.from("ner_wifi").update({ reminded_at: new Date().toISOString() })
    .is("submitted_at", null).is("reminded_at", null)
    .gt("install_at", new Date(now).toISOString()).lte("install_at", new Date(now + 864e5).toISOString())
    .select()) as any[];
  for (const w of rows) {
    await notify(`No Wi-Fi code yet: ${w.shul_name}`,
      `<p>The install for ${esc(w.shul_name)} is ${when(w.install_at)} and they haven't sent the Wi-Fi code.</p>` +
      `<p>Their link: ${SITE}/wifi/${w.token}</p>`, SERVICE);
  }
}

async function markPaid(id: string, via: string) {
  // Only the first caller flips it, so the notice goes out once.
  const rows = await run(db.from("ner_invoices").update({ status: "paid", paid_via: via, paid_at: new Date().toISOString() })
    .eq("id", id).eq("status", "unpaid").select());
  const inv = rows?.[0];
  if (inv && via !== "cash") {
    await notify(`Paid: ${inv.shul_name} ${money(inv.total_cents)}`,
      `<p>Invoice ${code(inv)} was paid by ${via === "card" ? "card" : "Zelle"}.</p>`);
  }
}

/** Asks Stripe whether a started card payment went through. */
async function checkCard(inv: any) {
  if (inv.status !== "unpaid" || !inv.stripe_session_id) return inv;
  try {
    const s = await stripe().checkout.sessions.retrieve(inv.stripe_session_id);
    if (s.payment_status === "paid" && s.amount_total === inv.total_cents) {
      await markPaid(inv.id, "card");
      return { ...inv, status: "paid", paid_via: "card" };
    }
  } catch (e) { console.error("[stripe]", (e as Error).message); }
  return inv;
}

async function byToken(table: string, token: unknown) {
  const t = str(token, 64);
  const row = t.length === 32 ? await run(db.from(table).select("*").eq("token", t).maybeSingle()) : null;
  if (!row) throw new Bad("This link isn't valid", 404);
  return row as any;
}

const payView = (i: any) => ({
  code: code(i), shul_name: i.shul_name, contact_name: i.contact_name, items: i.items,
  total_cents: i.total_cents, warranty: i.warranty, status: i.status, zelle_to: ZELLE_TO,
});

// ── Anyone holding a link ──
const open: Record<string, (b: any) => Promise<unknown>> = {
  async pay_view(b) {
    return payView(await checkCard(await byToken("ner_invoices", b.token)));
  },
  async checkout(b) {
    const inv = await checkCard(await byToken("ner_invoices", b.token));
    if (inv.status !== "unpaid") throw new Bad(inv.status === "paid" ? "This invoice is already paid" : "This invoice was cancelled");
    // Reuse an open payment page, so a second tab can't lose track of the first.
    if (inv.stripe_session_id) {
      const old = await stripe().checkout.sessions.retrieve(inv.stripe_session_id).catch(() => null);
      if (old?.status === "open" && old.url && old.amount_total === inv.total_cents) return { url: old.url };
      if (old?.status === "complete") throw new Bad("A payment for this invoice is already processing");
    }
    const s = await stripe().checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      line_items: inv.items.map((x: any) => ({
        quantity: 1,
        price_data: { currency: "usd", unit_amount: x.amount_cents, product_data: { name: x.label } },
      })),
      ...(inv.email ? { customer_email: inv.email } : {}),
      metadata: { ner_invoice: inv.id },
      payment_intent_data: { description: `${code(inv)} ${inv.shul_name}`, metadata: { ner_invoice: inv.id } },
      success_url: `${SITE}/pay/${inv.token}`,
      cancel_url: `${SITE}/pay/${inv.token}`,
    });
    await run(db.from("ner_invoices").update({ stripe_session_id: s.id }).eq("id", inv.id));
    return { url: s.url };
  },
  async wifi_view(b) {
    const w = await byToken("ner_wifi", b.token);
    return { shul_name: w.shul_name, submitted: !!w.submitted_at, install: w.install_at ? when(w.install_at) : null };
  },
  async wifi_submit(b) {
    const w = await byToken("ner_wifi", b.token);
    const wifi_name = str(b.wifi_name, 100), wifi_password = String(b.wifi_password ?? "").slice(0, 100);
    if (!wifi_name) throw new Bad("Please enter the Wi-Fi name");
    await run(db.from("ner_wifi").update({ wifi_name, wifi_password, notes: str(b.notes, 1000), submitted_at: new Date().toISOString() }).eq("id", w.id));
    await notify(`Wi-Fi details received: ${w.shul_name}`, `<p>${esc(w.shul_name)} sent their Wi-Fi details. See them in the <a href="${SITE}/admin?tab=billing">Billing tab</a>.</p>`, SERVICE);
    return { ok: true };
  },
};

// ── The Gmail script reporting Zelle alerts ──
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2));

async function zelle(b: any) {
  const row = await run(db.from("ner_billing_secret").select("secret").eq("id", 1).single()) as any;
  if (str(b.secret, 100) !== row.secret) throw new Bad("Not allowed", 403);
  await remindWifi();
  let unpaid = await run(db.from("ner_invoices").select("*").eq("status", "unpaid")) as any[];
  // Card payments where the customer closed the page before returning.
  for (const i of unpaid) await checkCard(i);
  unpaid = await run(db.from("ner_invoices").select("*").eq("status", "unpaid")) as any[];

  let matched = 0;
  for (const p of (Array.isArray(b.payments) ? b.payments : []).slice(0, 50)) {
    const confirmation = str(p.confirmation, 60), sender = str(p.sender, 100), memo = str(p.memo, 200);
    const amount_cents = Math.round(Number(p.amount) * 100);
    const paid_on = /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : null;
    if (!confirmation || !(amount_cents > 0) || !paid_on) continue;
    if (await run(db.from("ner_zelle").select("confirmation").eq("confirmation", confirmation).maybeSingle())) continue;

    // A payment can't be for an invoice written after it (a day of slack for time zones).
    const live = unpaid.filter((i) => paid_on >= new Date(Date.parse(i.created_at) - 864e5).toISOString().slice(0, 10));
    const num = memo.match(/\bNM[\s-]*(\d{4,})\b/i)?.[1];
    const named = live.find((i) => String(i.number) === num);
    const sameAmount = live.filter((i) => i.total_cents === amount_cents);
    // Personal payments that fit no invoice are not stored at all.
    if (!named && !sameAmount.length) continue;

    let hit = named && named.total_cents === amount_cents ? named : null;
    if (!hit && !num) {
      const from = words(`${sender} ${memo}`);
      const byName = sameAmount.filter((i) => [...words(`${i.contact_name} ${i.shul_name}`)].filter((w) => from.has(w) && w !== "shul").length >= 2);
      if (byName.length === 1) hit = byName[0];
    }
    await run(db.from("ner_zelle").insert({ confirmation, sender, amount_cents, memo, paid_on, invoice_id: hit?.id ?? null }));
    if (hit) {
      await markPaid(hit.id, "zelle");
      unpaid = unpaid.filter((i) => i.id !== hit.id);
      matched++;
    } else {
      await notify(`Check this Zelle: ${esc(sender)} ${money(amount_cents)}`,
        `<p>It may be for an invoice. Confirm or dismiss it in the <a href="${SITE}/admin?tab=billing">Billing tab</a>.</p>`);
    }
  }
  return { ok: true, matched };
}

// ── Ner staff ──
function invoiceFields(b: any) {
  const items = (Array.isArray(b.items) ? b.items : [])
    .map((x: any) => ({ label: str(x.label, 120), amount_cents: Math.round(Number(x.amount_cents)) }))
    .filter((x: any) => x.label && x.amount_cents > 0).slice(0, 20);
  const total_cents = items.reduce((n: number, x: any) => n + x.amount_cents, 0);
  const shul_name = str(b.shul_name);
  if (!shul_name || total_cents < 50) throw new Bad("Enter the shul's name and at least one charge");
  return {
    shul_name, items, total_cents, contact_name: str(b.contact_name), email: str(b.email, 320), phone: str(b.phone, 50),
    warranty: b.warranty !== false, inquiry_id: /^[0-9a-f-]{36}$/.test(b.inquiry_id) ? b.inquiry_id : null,
  };
}

const staff: Record<string, (b: any) => Promise<unknown>> = {
  async list() {
    const q = () => run(db.from("ner_invoices").select("*").order("number", { ascending: false }));
    for (const i of await q() as any[]) await checkCard(i);
    const [invoices, expenses, wifi, payments, secret] = await Promise.all([
      q(),
      run(db.from("ner_expenses").select("*").order("spent_on", { ascending: false })),
      run(db.from("ner_wifi").select("*").order("created_at", { ascending: false })),
      run(db.from("ner_zelle").select("*").is("invoice_id", null).eq("dismissed", false).order("paid_on", { ascending: false })),
      run(db.from("ner_billing_secret").select("secret").eq("id", 1).single()),
    ]);
    return { invoices, expenses, wifi, payments, secret: (secret as any).secret };
  },
  async create_invoice(b) {
    return await run(db.from("ner_invoices").insert(invoiceFields(b)).select().single());
  },
  async send_invoice(b) {
    const i = await run(db.from("ner_invoices").select("*").eq("id", str(b.id, 40)).single()) as any;
    if (!i.email) throw new Bad("This invoice has no email address");
    if (i.status !== "unpaid") throw new Bad("This invoice isn't waiting for payment");
    const rows = i.items.map((x: any) => `<tr><td style="padding:4px 24px 4px 0">${esc(x.label)}</td><td align="right">${money(x.amount_cents)}</td></tr>`).join("");
    await email(i.email, `Invoice ${code(i)} from Ner Media: ${money(i.total_cents)}`,
      `<p>Hi ${esc(i.contact_name || i.shul_name)},</p><p>Thank you for choosing Ner Screens. Here is your invoice for ${esc(i.shul_name)}.</p>` +
      `<table>${rows}<tr><td style="padding-top:8px"><b>Total</b></td><td align="right" style="padding-top:8px"><b>${money(i.total_cents)}</b></td></tr></table>` +
      button(`${SITE}/pay/${i.token}`, "View and pay") +
      `<p>You can pay by card or by Zelle to ${ZELLE_TO} (write ${code(i)} in the memo).</p><p>Ner Media · 732-503-2116</p>`);
    await run(db.from("ner_invoices").update({ sent_at: new Date().toISOString() }).eq("id", i.id));
    return { ok: true };
  },
  async mark_paid(b) {
    await markPaid(str(b.id, 40), ["zelle", "cash"].includes(b.via) ? b.via : "cash");
    return { ok: true };
  },
  async void_invoice(b) {
    const i = await checkCard(await run(db.from("ner_invoices").select("*").eq("id", str(b.id, 40)).single()));
    if (i.status !== "unpaid") throw new Bad("Only an unpaid invoice can be cancelled");
    if (i.stripe_session_id) await stripe().checkout.sessions.expire(i.stripe_session_id).catch(() => {});
    await run(db.from("ner_invoices").update({ status: "void" }).eq("id", i.id));
    return { ok: true };
  },
  async add_expense(b) {
    const description = str(b.description), amount_cents = Math.round(Number(b.amount_cents));
    if (!description || !(amount_cents > 0)) throw new Bad("Enter what it was and the amount");
    await run(db.from("ner_expenses").insert({
      description, amount_cents, vendor: str(b.vendor, 100),
      invoice_id: b.invoice_id || null, ...(b.spent_on ? { spent_on: b.spent_on } : {}),
    }));
    return { ok: true };
  },
  async delete_expense(b) {
    await run(db.from("ner_expenses").delete().eq("id", str(b.id, 40)));
    return { ok: true };
  },
  async create_wifi(b) {
    const shul_name = str(b.shul_name);
    if (!shul_name) throw new Bad("Enter the shul's name");
    return await run(db.from("ner_wifi").insert({ shul_name, email: str(b.email, 320), install_at: dateOrNull(b.install_at) }).select().single());
  },
  async set_install(b) {
    await run(db.from("ner_wifi").update({ install_at: dateOrNull(b.install_at), reminded_at: null }).eq("id", str(b.id, 40)));
    return { ok: true };
  },
  async send_wifi(b) {
    const w = await run(db.from("ner_wifi").select("*").eq("id", str(b.id, 40)).single()) as any;
    if (!w.email) throw new Bad("No email address for this one. Copy the link instead.");
    await email(w.email, "Your Wi-Fi details for your Ner screen",
      `<p>Hi,</p><p>So we can set up the screen for ${esc(w.shul_name)}, please enter your Wi-Fi name and password here:</p>` +
      (w.install_at ? `<p><b>Installation: ${when(w.install_at)}.</b> Please send the details before then.</p>` : "") +
      button(`${SITE}/wifi/${w.token}`, "Enter Wi-Fi details") + `<p>Ner Media · 732-503-2116</p>`, SERVICE);
    return { ok: true };
  },
  async assign_zelle(b) {
    const confirmation = str(b.confirmation, 60);
    if (!b.invoice_id) {
      await run(db.from("ner_zelle").update({ dismissed: true }).eq("confirmation", confirmation));
    } else {
      await run(db.from("ner_zelle").update({ invoice_id: b.invoice_id }).eq("confirmation", confirmation));
      await markPaid(b.invoice_id, "zelle");
    }
    return { ok: true };
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json().catch(() => ({}));
    const action = str(b.action, 40);
    if (Object.hasOwn(open, action)) return json(await open[action](b));
    if (action === "zelle") return json(await zelle(b));
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token || !(await isNerStaff(token))) throw new Bad("Ner staff only", 403);
    if (!Object.hasOwn(staff, action)) throw new Bad("Unknown request");
    return json(await staff[action](b));
  } catch (e) {
    if (!(e instanceof Bad)) console.error((e as Error).message);
    return json({ error: e instanceof Bad ? e.message : "Something went wrong" }, e instanceof Bad ? e.status : 500);
  }
});
