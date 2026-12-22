import test from "node:test";
import assert from "node:assert/strict";
import { chargeOjc, ojcConfig, OJC_BASE } from "../supabase/functions/funds/charge.ts";
const cfg = { base: OJC_BASE, user: "u", pass: "p", orgKey: "ORG", test: true };
const c = { id: "d1", cardNumber: "6900664467242419", exp: "1226", cents: 1850 };
const reply = (status, text = "") => async () => new Response(text, { status });

test("sends exactly what OJC's document asks for", async () => {
  let u, o;
  await chargeOjc(cfg, c, async (a, b) => { u = a; o = b; return new Response("2247253", { status: 200 }); });
  assert.equal(u, "https://api.ojcfund.org:3391/api/vouchers/processcharitycardtransaction");
  assert.equal(o.method, "POST"); assert.equal(o.headers.Authorization, "Basic " + Buffer.from("u:p").toString("base64"));
  assert.deepEqual(JSON.parse(o.body), { CardNo: c.cardNumber, ExpDate: "1226", OrgId: "ORG", Amount: 18.5, ExternalreferenceId: "d1", SplitByMonths: 0 });
});
test("approved, whichever way the reference number comes back", async () => {
  for (const t of ["2247253", '"2247253"', '{"ReferenceNumber":2247253,"ExternalReferenceId":"d1"}', '{"ExternalReferenceId":"d1","refNumber":"2247253"}'])
    assert.deepEqual(await chargeOjc(cfg, c, reply(200, t)), { outcome: "paid", reference: "2247253" });
});
test("documented refusals are declines", async () => {
  for (const s of [401, 451, 452, 461, 462]) assert.equal((await chargeOjc(cfg, c, reply(s))).outcome, "declined");
});
test("anything unclear is never called a decline", async () => {
  for (const f of [reply(500), reply(502, "<html>"), reply(400, "?"), reply(200, "<html>"), async () => { throw new Error("timeout"); }])
    assert.equal((await chargeOjc(cfg, c, f)).outcome, "unknown");
});
test("a live site can never use the test login", () => {
  const e = (o) => (k) => o[k], s = { ojc_org_key: "k" }, t = { OJC_SANDBOX_ORG: "demo", OJC_SANDBOX_USER: "a", OJC_SANDBOX_PASS: "b" };
  assert.equal(ojcConfig({ slug: "kerenzichronatara" }, s, e(t)), null);
  assert.equal(ojcConfig({ slug: "demo" }, s, e(t)).test, true);
  assert.equal(ojcConfig({ slug: "x" }, s, e({ ...t, OJC_API_USER: "l", OJC_API_PASS: "m" })).user, "l");
  assert.equal(ojcConfig({ slug: "x" }, {}, e({ OJC_API_USER: "l", OJC_API_PASS: "m" })), null);
});
