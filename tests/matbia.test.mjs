// node --test tests/*.test.mjs  (talks to Matbia's public test system; no real money)
import test from "node:test";
import assert from "node:assert/strict";
import { cardExpiry, chargeMatbia, matbiaConfig, MATBIA_SANDBOX, MATBIA_LIVE } from "../supabase/functions/funds/charge.ts";
const TOKEN = process.env.MATBIA_SANDBOX_TOKEN; // published at developers.matbia.org/authorization
const cfg = { base: MATBIA_SANDBOX, token: TOKEN, orgHandle: "x", test: true };
// The test system publishes a tax ID but no organization key, so swap it in here; the rest of the request is untouched.
const viaTaxId = (u, o) => fetch(u, { ...o, body: JSON.stringify({ ...JSON.parse(o.body), orgUserHandle: null, orgTaxId: "112233448", orgName: "Khal Sample", orgEmail: "office@example.org" }) });
const GOOD = "8628249448173425", EMPTY = "8628249723938096";
const c = (o = {}) => ({ id: crypto.randomUUID(), cardNumber: GOOD, exp: "1228", cents: 1800, note: "site check", ...o });
const reply = (o) => async () => ({ json: async () => o });

test("expiry", () => {
  const now = new Date("2026-12-22");
  assert.equal(cardExpiry("12/28", now), "1228"); assert.equal(cardExpiry("1/2029", now), "0129"); assert.equal(cardExpiry("1228", now), "1228");
  for (const x of ["13/28", "", "abc", "01/25", "12"]) assert.equal(cardExpiry(x, now), null);
});
test("a live site can never use test mode", () => {
  const env = (o) => (k) => o[k], s = { matbia_org_handle: "h" };
  const e = { MATBIA_SANDBOX_ORG: "demo", MATBIA_SANDBOX_TOKEN: "t" };
  assert.equal(matbiaConfig({ slug: "kerenzichronatara" }, s, env(e)), null);
  assert.equal(matbiaConfig({ slug: "demo" }, s, env(e)).base, MATBIA_SANDBOX);
  assert.equal(matbiaConfig({ slug: "kerenzichronatara" }, s, env({ ...e, MATBIA_API_TOKEN: "L" })).base, MATBIA_LIVE);
  assert.equal(matbiaConfig({ slug: "x" }, {}, env({ MATBIA_API_TOKEN: "L" })), null);
});
test("unclear answers are never treated as declined", async () => {
  for (const f of [reply({ status: "Error", error: "previous transaction is still processing" }), reply({ status: "Failed", error: null }), reply({}), async () => { throw new Error("timeout"); }])
    assert.equal((await chargeMatbia(cfg, c(), f)).outcome, "unknown");
});
test("quarterly is refused without calling Matbia", async () => {
  assert.equal((await chargeMatbia(cfg, c({ interval: "quarter", count: 4 }), () => assert.fail())).outcome, "declined");
});
const live = { skip: !TOKEN };
test("sandbox: charge", live, async () => { const r = await chargeMatbia(cfg, c(), viaTaxId); console.log(r); assert.equal(r.outcome, "paid"); assert.ok(r.reference); });
test("sandbox: no funds", live, async () => { const r = await chargeMatbia(cfg, c({ cardNumber: EMPTY }), viaTaxId); console.log(r); assert.equal(r.outcome, "declined"); });
test("sandbox: wrong number", live, async () => assert.equal((await chargeMatbia(cfg, c({ cardNumber: "1234567812345678" }), viaTaxId)).outcome, "declined"));
test("sandbox: same donation twice", live, async () => { const x = c(); const a = await chargeMatbia(cfg, x, viaTaxId), b = await chargeMatbia(cfg, x, viaTaxId); console.log(a, b); assert.equal(a.outcome, "paid"); assert.ok(b.outcome === "unknown" || b.reference === a.reference); });
test("sandbox: monthly", live, async () => { const r = await chargeMatbia(cfg, c({ interval: "month", count: 12 }), viaTaxId); console.log(r); assert.equal(r.outcome, "paid"); });
