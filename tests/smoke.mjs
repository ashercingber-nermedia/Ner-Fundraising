// Smoke check: opens the main pages of each organization and fails if one is blank or throws.
// Usage:
//   node tests/smoke.mjs local [port]   -> a local "vite preview" build (practice copy), pages opened with ?org=<slug>
//   node tests/smoke.mjs live           -> the live sites at <slug>.nermediagroup.com
// Read-only: it never presses Donate or signs in.
import { createRequire } from "node:module";
// Playwright comes from the project if installed, otherwise from the machine's global tools.
const require = createRequire(import.meta.url);
let pw;
try { pw = require("playwright"); } catch { pw = require("/opt/node-tools/node_modules/playwright"); }
const { chromium } = pw;

const mode = process.argv[2] || "local";
const port = process.argv[3] || "4173";
const ORGS = (process.env.SMOKE_ORGS || "nerpractice,kerenzichronatara,phnightkollel,kollel-tiferes-moshe").split(",");
import { readFileSync } from "node:fs";
// Each organization's main campaign, read with the site's public key (same as any visitor).
const env = Object.fromEntries(readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n")
  .filter((l) => /^VITE_\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
async function mainCampaign(org) {
  const h = { apikey: env.VITE_SUPABASE_KEY, Authorization: `Bearer ${env.VITE_SUPABASE_KEY}` };
  const o = await (await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/organizations?slug=eq.${org}&select=id,domains`, { headers: h })).json();
  if (!o[0]) return null;
  // Only addresses on nermediagroup.com: an org's own domain may still point at its old site.
  const own = (o[0].domains || []).find((d) => d.endsWith(".nermediagroup.com"));
  if (own) hosts[org] = own;
  const c = await (await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/campaigns?org_id=eq.${o[0].id}&is_default=eq.true&select=slug`, { headers: h })).json();
  return c[0]?.slug || null;
}
// Live: the organization's extra nermediagroup.com address when it has one (e.g. phkollel.nermediagroup.com), else <slug>.nermediagroup.com
const hosts = {};
const url = (org, path) => mode === "live"
  ? `https://${hosts[org] || `${org}.nermediagroup.com`}${path}`
  : `http://localhost:${port}${path}${path.includes("?") ? "&" : "?"}org=${org}`;

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
  proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "localhost,127.0.0.1" } : undefined,
});
let failed = 0;
for (const org of ORGS) {
  const main = await mainCampaign(org);
  const PAGES = ["/", ...(main ? [`/c/${main}`, `/c/${main}/donate`] : [])];
  for (const path of PAGES) {
    for (const phone of [false, true]) {
      const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true } : {});
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const u = url(org, path);
      try {
        await page.goto(u, { waitUntil: "networkidle", timeout: 30000 });
        await page.waitForTimeout(1500);
        const text = (await page.locator("body").innerText()).trim();
        const problems = [];
        if (text.length < 20) problems.push("page is blank");
        if (/something went wrong|page not found/i.test(text)) problems.push("shows an error");
        if (errors.length) problems.push("script error: " + errors[0].slice(0, 120));
        if (problems.length) { failed++; console.log(`FAIL ${u}${phone ? " (phone)" : ""}: ${problems.join("; ")}`); }
        else console.log(`ok   ${u}${phone ? " (phone)" : ""}`);
      } catch (e) {
        failed++; console.log(`FAIL ${u}: ${e.message.split("\n")[0]}`);
      }
      await ctx.close();
    }
  }
}
// Every link on each organization's donor pages: opens it and fails on a dead end.
// Pages on the site are opened in the same tab (so a test copy keeps its organization); other sites only have to answer.
for (const org of ORGS) {
  const main = await mainCampaign(org);
  const starts = ["/", ...(main ? [`/c/${main}`, `/c/${main}/donate`] : [])];
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const found = new Map(); // address -> page it was found on
  for (const path of starts) {
    try {
      await page.goto(url(org, path), { waitUntil: "networkidle", timeout: 30000 });
      await page.waitForTimeout(1000);
      const hrefs = await page.$$eval("a[href]", (as) => as.map((a) => a.href));
      for (const h of hrefs) if (/^https?:/.test(h) && !found.has(h.split("#")[0])) found.set(h.split("#")[0], path);
    } catch { /* the page check above already reports pages that don't open */ }
  }
  const origin = new URL(url(org, "/")).origin;
  let checked = 0;
  for (const [href, from] of [...found].slice(0, 80)) {
    const mine = href.startsWith(origin);
    try {
      if (mine) {
        errors.length = 0;
        await page.goto(href, { waitUntil: "networkidle", timeout: 30000 });
        await page.waitForTimeout(800);
        const text = (await page.locator("body").innerText()).trim();
        if (text.length < 20 || /page not found|something went wrong/i.test(text) || errors.length) {
          failed++; console.log(`FAIL link ${href} (on ${org} ${from}): ${text.length < 20 ? "blank" : errors.length ? "script error" : "error page"}`);
        }
      } else {
        const r = await page.request.get(href, { timeout: 20000, maxRedirects: 5 });
        if (r.status() >= 400 && r.status() !== 403 && r.status() !== 405) { failed++; console.log(`FAIL link ${href} (on ${org} ${from}): answers ${r.status()}`); }
      }
      checked++;
    } catch (e) { failed++; console.log(`FAIL link ${href} (on ${org} ${from}): ${e.message.split("\n")[0]}`); }
  }
  console.log(`ok   ${org}: ${checked} links checked`);
  await ctx.close();
}

// Lasting links, on the practice site: its campaign was renamed from "general" and its team from "Practice Team".
if (ORGS.includes("nerpractice")) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const checks = [
    ["old campaign address goes to the new one", "/c/general", async () => (await page.url()).includes("/c/general-renamed")],
    ["old team name still finds the team", "/team/practice-team", async () => !/no longer part of this campaign/i.test(await page.locator("body").innerText())],
  ];
  for (const [what, path, ok] of checks) {
    try {
      await page.goto(url("nerpractice", path), { waitUntil: "networkidle", timeout: 30000 });
      await page.waitForTimeout(1500);
      if (await ok()) console.log(`ok   ${what}`); else { failed++; console.log(`FAIL ${what} (${page.url()})`); }
    } catch (e) { failed++; console.log(`FAIL ${what}: ${e.message.split("\n")[0]}`); }
  }
  await ctx.close();
}
await browser.close();
console.log(failed ? `${failed} page(s) failed` : "All pages ok");
process.exit(failed ? 1 : 0);
