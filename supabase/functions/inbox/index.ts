// Gift inbox: Resend posts here (email.received) when mail reaches <slug>@gifts.nermediagroup.com.
// The webhook address carries a secret key, checked against its hash in the database. Deployed with JWT checks off.
// Only upgraded sites (plan 'pro') keep what arrives; each email waits in gift_inbox until an admin adds or ignores it.
import { createClient } from "npm:@supabase/supabase-js@2";
import { parseGift, toText } from "./parse.ts";

const DOMAIN = "gifts.nermediagroup.com";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ok = (msg: string, status = 200) => new Response(JSON.stringify({ msg }), { status, headers: { "Content-Type": "application/json" } });

async function readEmail(id: string) {
  const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(id)}`, {
    // The sending key (RESEND_API_KEY) can only send, so reading mail needs its own full-access key.
    headers: { Authorization: `Bearer ${Deno.env.get("RESEND_RECEIVING_KEY") || Deno.env.get("RESEND_API_KEY")}` },
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return await r.json();
}

const bare = (a: unknown) => String(a || "").match(/<([^>]+)>/)?.[1] || String(a || "");

Deno.serve(async (req) => {
  if (req.method !== "POST") return ok("POST only", 405);
  const key = new URL(req.url).searchParams.get("key") || "";
  const { data: good } = await db.rpc("inbox_token_ok", { p_token: key });
  if (!good) return ok("Not allowed", 401);
  let ev: any;
  try { ev = await req.json(); } catch { return ok("Bad body", 400); }
  if (ev?.type !== "email.received" || !ev?.data?.email_id) return ok("ignored");
  const d = ev.data;
  const slugs = new Set<string>();
  for (const a of [...(d.to || []), ...(d.cc || []), ...(d.bcc || []), ...(d.received_for || [])]) {
    const m = bare(a).toLowerCase().trim().match(/^([a-z0-9-]+)(?:\+[^@]*)?@(.+)$/);
    if (m && m[2] === DOMAIN) slugs.add(m[1]);
  }
  if (!slugs.size) return ok("not for a site");
  const { data: orgs } = await db.from("organizations").select("id, slug, plan").in("slug", [...slugs]);
  const keep = (orgs || []).filter((o) => o.plan === "pro");
  if (!keep.length) return ok("no upgraded site");
  try {
    const mail = await readEmail(d.email_id);
    const subject = String(mail.subject ?? d.subject ?? "").slice(0, 300);
    const from = bare(mail.from ?? d.from).slice(0, 200);
    const body = toText(mail.text, mail.html).slice(0, 20000);
    const p = parseGift(subject, body, from);
    for (const o of keep) {
      const { error } = await db.from("gift_inbox").upsert({
        org_id: o.id, email_id: `${d.email_id}:${o.slug}`, received_at: mail.created_at || d.created_at || new Date().toISOString(),
        from_addr: from, subject, body, ...p,
      }, { onConflict: "email_id", ignoreDuplicates: true });
      if (error) throw error;
    }
    return ok("saved");
  } catch (e) {
    console.error("inbox", e);
    return ok("error", 500); // Resend retries
  }
});
