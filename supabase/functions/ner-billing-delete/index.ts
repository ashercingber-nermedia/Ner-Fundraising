// Deletes a cancelled invoice for good. Ner staff only.
import { createClient } from "npm:@supabase/supabase-js@2";
import { SCREENS_KEY, SCREENS_URL } from "./screens.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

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
  // Only cancelled invoices can be removed, so payment records are never lost.
  const { data, error } = await db.from("ner_invoices").delete().eq("id", String(id)).eq("status", "void").select("id");
  if (error) { console.error(error.message); return json({ error: "Couldn't delete it" }, 500); }
  return data.length ? json({ ok: true }) : json({ error: "Only a cancelled invoice can be deleted" }, 400);
});
