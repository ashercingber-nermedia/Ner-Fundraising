// Shared bits for the texts function (same database and secrets as the api function).
import { createClient } from "npm:@supabase/supabase-js@2";

export const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function fail(status: number, message: string): never { throw new HttpError(status, message); }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown) => typeof v === "string" && UUID.test(v);
export async function getOrg(id: string) {
  const { data } = await db.from("organizations").select("*").eq("id", id).maybeSingle();
  return data ?? fail(404, "Organization not found");
}
export async function getSecrets(orgId: string): Promise<any> {
  const { data, error } = await db.rpc("get_org_secrets", { p_org: orgId });
  if (error) throw error;
  return data || {};
}
