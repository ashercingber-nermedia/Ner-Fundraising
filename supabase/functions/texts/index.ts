// Ner Media fundraising: group texting through Connext (Admin > Texts).
// Routes: POST { action, ... } from the admin page or the call-list sheet bridge,
// and /connext-webhook?org=<slug> for incoming texts.
import { db, fail, getOrg, HttpError, isUuid } from "./base.ts";
import {
  handleConnextWebhook, sheetPending, textsAddContact, sheetSync, textsConnect, textsNewSheetKey, textsPreviewList, textsSend, textsSendList, textsStatus,
} from "./texts.ts";
import { shareSend } from "./share.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function requireAdmin(req: Request, orgId: string) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (token.split(".").length !== 3) fail(401, "Please sign in");
  const { data } = await db.auth.getUser(token);
  const user = data?.user;
  if (!user) fail(401, "Please sign in");
  const [{ data: p }, { data: m }] = await Promise.all([
    db.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle(),
    db.from("org_members").select("user_id").eq("user_id", user.id).eq("org_id", orgId).maybeSingle(),
  ]);
  if (!p && !m) fail(403, "Admin access required");
  return user;
}

async function adminOrg(b: any, req: Request) {
  if (!isUuid(b.org_id)) fail(400, "Missing organization");
  const user = await requireAdmin(req, b.org_id);
  return { org: await getOrg(b.org_id), user };
}

// Sending and setting up texts is part of the upgraded version (organizations.plan = 'pro', set by Ner Media).
async function upgradedOrg(b: any, req: Request) {
  const r = await adminOrg(b, req);
  if (r.org.plan !== "pro") fail(403, "Group texts come with the upgraded version. Call Ner Media at 732-503-2116 to upgrade.");
  return r;
}

const actions: Record<string, (b: any, req: Request) => Promise<unknown>> = {
  async texts_status(b, req) { const { org } = await adminOrg(b, req); return textsStatus(org); },
  async texts_connect(b, req) { const { org } = await upgradedOrg(b, req); return textsConnect(org); },
  async texts_sheet_key(b, req) { const { org } = await upgradedOrg(b, req); return textsNewSheetKey(org); },
  async texts_send(b, req) { const { org, user } = await upgradedOrg(b, req); return textsSend(org, b, user); },
  async share_send(b, req) { const { org, user } = await upgradedOrg(b, req); return shareSend(org, b, user); },
  async texts_preview_list(b, req) { const { org } = await adminOrg(b, req); return textsPreviewList(org); },
  async texts_add_contact(b, req) { const { org, user } = await upgradedOrg(b, req); return textsAddContact(org, b, user); },
  async texts_send_list(b, req) { const { org, user } = await upgradedOrg(b, req); return textsSendList(org, user); },
  // From the Apps Script on the call-list sheet, holding the sheet key made in Admin > Texts.
  async texts_sheet_pending(b) { return sheetPending(b); },
  async texts_sheet_sync(b) { return sheetSync(b); },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  try {
    if (url.pathname.endsWith("/connext-webhook")) return await handleConnextWebhook(req, url);
    const body = await req.json().catch(() => ({}));
    const handler = actions[String(body.action)];
    if (!handler) fail(400, "Unknown action");
    return json(await handler(body, req));
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error("[texts]", (e as Error).message);
    return json({ error: (e as Error).message || "Something went wrong" }, status);
  }
});
