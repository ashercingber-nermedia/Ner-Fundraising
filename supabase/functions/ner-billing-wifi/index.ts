// The email asking a customer to confirm the install time and send their Wi-Fi details. Ner staff only.
// The Billing tab uses this in place of send_wifi in ner-billing.
import { createClient } from "npm:@supabase/supabase-js@2";
import { SCREENS_KEY, SCREENS_URL } from "./screens.ts";

const SITE = "https://nermediagroup.com";
const FROM = "service@nermediagroup.com";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const ny = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", ...o });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const staff = token && await fetch(`${SCREENS_URL}/rest/v1/rpc/is_platform_admin`, {
    method: "POST",
    headers: { apikey: SCREENS_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: "{}",
  }).then(async (r) => r.ok && (await r.json()) === true);
  if (!staff) return json({ error: "Ner staff only" }, 403);

  const { id } = await req.json().catch(() => ({}));
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: w } = await db.from("ner_wifi").select("*").eq("id", String(id)).maybeSingle();
  if (!w) return json({ error: "Couldn't find that one" }, 404);
  if (!w.email) return json({ error: "No email address for this one. Copy the link instead." }, 400);

  const day = w.install_at && ny(w.install_at, { weekday: "long", month: "long", day: "numeric" });
  const time = w.install_at && ny(w.install_at, { hour: "numeric", minute: "2-digit" });
  const shul = esc(w.shul_name);
  const ask = day
    ? `<p>We could set up the screen for ${shul} on <b>${day} at ${time}</b>. Does that work for you? Just reply to this email to let us know.</p>` +
      `<p>Also, please send us your Wi-Fi name and password here:</p>`
    : `<p>To set up the screen for ${shul}, please send us your Wi-Fi name and password here:</p>`;
  const link = `${SITE}/wifi/${w.token}`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: `Ner Media <${FROM}>`, reply_to: FROM, to: [w.email],
      subject: day ? `Setting up your Ner screen on ${day}?` : "Setting up your Ner screen",
      html: `<p>Hi,</p>${ask}<p><a href="${link}" style="display:inline-block;background:#1a2d5a;color:#fff;padding:12px 26px;text-decoration:none;font-weight:bold">Enter Wi-Fi details</a></p><p>Thank you,<br>Ner Media \u00b7 732-503-2116</p>`,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) { console.error(await r.text()); return json({ error: "The email didn't send" }, 502); }
  return json({ ok: true });
});
