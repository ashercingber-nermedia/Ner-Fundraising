// Lists fundraising signups for the Setup Requests tab on the screens admin (nermediagroup.com/admin).
// That site has its own Supabase project, so the caller sends its login token from there and we ask
// that project whether the user is Ner staff. Read-only.
import { createClient } from "npm:@supabase/supabase-js@2";

const SCREENS_URL = "https://bhzcxtujfanyabwaibsl.supabase.co";
const SCREENS_KEY = "sb_publishable_Li6Uh2BvllXNdHGgwlLupQ_yIXCLEow"; // public key

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function isNerStaff(token: string) {
  const r = await fetch(`${SCREENS_URL}/rest/v1/rpc/is_platform_admin`, {
    method: "POST",
    headers: { apikey: SCREENS_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: "{}",
  });
  return r.ok && (await r.json()) === true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || !(await isNerStaff(token))) return json({ error: "Ner staff only" }, 403);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data, error } = await db.from("organizations")
    .select("name, slug, owner_email, status, plan, created_at")
    .order("created_at", { ascending: false }).limit(200);
  if (error) return json({ error: "Couldn't load signups" }, 500);
  return json({ signups: data });
});
