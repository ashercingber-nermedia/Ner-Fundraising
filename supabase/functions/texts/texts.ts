// Group texting through the organization's Connext account.
// - Connext posts every incoming text to /connext-webhook?org=<slug>; it is saved, passed on to the
//   rest of the group, and read for call-list updates ("called 12", "12 pledged 5000", "12 money in").
// - Admins read every conversation and send from Admin > Texts.
// - A small Apps Script on the call-list Google Sheet (the "sheet bridge") pulls the updates into the
//   sheet and pushes the sheet's list and Callers tab here, using a key made in Admin > Texts.
import { db, fail, getSecrets } from "./base.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const CX = "https://api.connext.ms/api/v1";
const MAX_TEXT = 1200;

export const phone10 = (v: unknown) => {
  let d = String(v ?? "").replace(/\D/g, "");
  if (d.length === 11 && d[0] === "1") d = d.slice(1);
  return d.length === 10 ? d : "";
};
// Plain characters for the texts we write ourselves, so they aren't charged as extra parts.
const ascii = (s: unknown) => String(s ?? "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
  .replace(/[\u2013\u2014]/g, "-").replace(/[^\n\x20-\x7e]/g, "");
const cleanName = (v: unknown, max = 60) => ascii(v).replace(/\s+/g, " ").trim().slice(0, max);
const toHex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
export async function sha256(text: string) {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

type Picture = { name: string; type: string; bytes: Uint8Array };
const PIC_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif" };

/** Checks the pictures sent by the Texts page ([{ type, data: base64 }]). */
export function readPictures(v: unknown): Picture[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) fail(400, "Could not read the pictures");
  if (v.length > 5) fail(400, "Up to 5 pictures at a time");
  return v.map((p: any, i: number) => {
    const ext = PIC_TYPES[String(p?.type)];
    if (!ext) fail(400, "Pictures must be JPG, PNG or GIF");
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(String(p.data || "")), (c) => c.charCodeAt(0)); } catch { return fail(400, "Could not read that picture"); }
    if (!bytes.length) fail(400, "Could not read that picture");
    if (bytes.length > 3.5 * 1024 * 1024) fail(400, "That picture is too big (max 3.5 MB)");
    return { name: `picture-${i + 1}.${ext}`, type: String(p.type), bytes };
  });
}

/** Sends pictures (with optional words) as one picture text. Built by hand because Connext wants the
 *  "body" part typed application/json, and FormData would turn that into a file. */
async function cxPictures(key: string, to: string[], message: string, pics: Picture[]) {
  const edge = "----nermedia" + crypto.randomUUID().replace(/-/g, "");
  const body = JSON.stringify({ types: ["sms"], recipients: to, ...(message ? { message } : {}) });
  const parts: (string | Uint8Array)[] = [`--${edge}\r\nContent-Disposition: form-data; name="body"\r\nContent-Type: application/json\r\n\r\n${body}\r\n`];
  pics.forEach((p, i) => parts.push(`--${edge}\r\nContent-Disposition: form-data; name="media${i}"; filename="${p.name}"\r\nContent-Type: ${p.type}\r\n\r\n`, p.bytes, "\r\n"));
  parts.push(`--${edge}--\r\n`);
  const res = await fetch(`${CX}/blasts/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": `multipart/form-data; boundary=${edge}` },
    body: await new Blob(parts as BlobPart[]).arrayBuffer(),
    signal: AbortSignal.timeout(60000),
  });
  const txt = await res.text();
  if (!res.ok) {
    let m = txt;
    try { m = JSON.parse(txt).message || txt; } catch { /* plain text */ }
    throw new Error(`Connext (${res.status}): ${m}`.slice(0, 300));
  }
}

export async function cx(key: string, method: string, path: string, body?: unknown) {
  const res = await fetch(CX + path, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(body ? { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const txt = await res.text();
  if (!res.ok) {
    let m = txt;
    try { m = JSON.parse(txt).message || txt; } catch { /* plain text */ }
    throw new Error(`Connext (${res.status}): ${m}`.slice(0, 300));
  }
  return txt ? JSON.parse(txt) : null;
}

export function splitText(s: string): string[] {
  if (s.length <= MAX_TEXT) return [s];
  const target = Math.ceil(s.length / Math.ceil(s.length / MAX_TEXT));
  const parts: string[] = [];
  let cur = "";
  for (const line of s.split("\n")) {
    if (cur && ((cur + "\n" + line).length > MAX_TEXT || (cur.length >= target && line === ""))) { parts.push(cur); cur = line; }
    else cur = cur ? cur + "\n" + line : line;
  }
  if (cur) parts.push(cur);
  return parts.map((p) => p.replace(/^\n+/, "")).filter(Boolean);
}

/** Sends one text (split if long) to the given phones. Returns an error message or null. */
async function blast(key: string, to: string[], message: string): Promise<string | null> {
  try {
    for (const part of splitText(message)) await cx(key, "POST", "/blasts/send", { types: ["sms"], recipients: to, message: part });
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

async function connextKey(orgId: string) {
  const s = await getSecrets(orgId);
  if (!s.connext_api_key) fail(400, "Add the Connext API key in Settings first");
  return s.connext_api_key as string;
}

async function contactsOf(orgId: string) {
  const { data } = await db.from("text_contacts").select("name, full_name, phone").eq("org_id", orgId).order("created_at");
  return (data || []) as { name: string; full_name: string | null; phone: string }[];
}

/** Adds someone to the group right away and queues them for the sheet's Callers tab. */
export async function addCaller(org: any, name: string, phone: string, addedBy: string) {
  const existing = (await contactsOf(org.id)).find((c) => c.phone === phone);
  if (existing) return { added: false, existing: existing.name };
  const { error } = await db.from("text_contacts").insert({ org_id: org.id, name, full_name: name, phone });
  if (error && (error as any).code !== "23505") throw error;
  await db.from("text_caller_adds").insert({ org_id: org.id, name, phone, added_by: addedBy });
  return { added: true };
}

/** "add Moshe Katz 732-555-1234" (name and number in either order). Null when it isn't an add. */
export function parseAdd(text: string) {
  const m = /^\s*add\s+(.+)$/is.exec(text);
  if (!m) return null;
  const ph = m[1].match(/\+?1?[\s.\-(]*\d{3}[\s.\-)]*\d{3}[\s.\-]*\d{4}/);
  if (!ph) return null;
  const phone = phone10(ph[0]);
  const name = cleanName(m[1].replace(ph[0], " ").replace(/[,;:()]/g, " ").replace(/\b(to the group|please|pls)\b/gi, " "), 60);
  if (!phone || !name) return null;
  const nice = name === name.toLowerCase() ? name.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : name;
  return { name: nice, phone };
}

/** Sends and records an outgoing text. */
export async function sendAndRecord(org: any, to: string[], message: string, meta: { to_group: boolean; phone?: string; contact_name?: string; sent_by: string; pictures?: Picture[] }) {
  const key = await connextKey(org.id);
  const pics = meta.pictures || [];
  const list = [...new Set(to.map(phone10).filter(Boolean))];
  if (!list.length) fail(400, "Nobody to send to yet. Add phone numbers in the sheet's Callers tab.");
  const body = String(message || "").trim().slice(0, 3000);
  if (!body && !pics.length) fail(400, "Type a message or add a picture first");
  let error: string | null = null;
  // Words go with the pictures; long words go first as their own text.
  const long = body.length > MAX_TEXT;
  if (!pics.length || long) error = await blast(key, list, body);
  if (pics.length && !error) {
    try { await cxPictures(key, list, long ? "" : body, pics); } catch (e) { error = (long ? "The words went out but not the pictures: " : "") + (e as Error).message; }
  }
  const picNote = pics.length ? `${pics.length} picture${pics.length > 1 ? "s" : ""}` : null;
  await db.from("text_messages").insert({
    org_id: org.id, direction: "out", body: body || `(${picNote})`, note: body ? picNote : null, to_group: meta.to_group, phone: meta.phone || null,
    contact_name: meta.contact_name || null, recipients: list.length, sent_by: meta.sent_by,
    status: error ? "failed" : "sent", error,
  });
  if (error) fail(502, error);
  return { sent: list.length };
}

// ───────────── The call list (cached copy of the sheet) ─────────────
type Row = { num: number; name: string; caller: string; called: boolean; amount: string; moneyIn: boolean; collects: string };

function cleanRows(rows: unknown): Row[] {
  if (!Array.isArray(rows)) return [];
  const out: Row[] = [];
  for (const r of rows.slice(0, 2000) as any[]) {
    const num = Math.round(Number(r?.num) || 0);
    const name = cleanName(r?.name, 80);
    if (!num || !name) continue;
    out.push({
      num, name, caller: cleanName(r?.caller), called: r?.called === true,
      amount: cleanName(r?.amount, 20), moneyIn: r?.moneyIn === true, collects: cleanName(r?.collects),
    });
  }
  return out;
}

async function getList(orgId: string): Promise<{ rows: Row[]; synced: boolean }> {
  const { data } = await db.from("text_list").select("rows, synced_at").eq("org_id", orgId).maybeSingle();
  return { rows: (data?.rows || []) as Row[], synced: !!data?.synced_at };
}

function rowLine(r: Row) {
  const bits: string[] = [];
  if (r.called) bits.push("called");
  if (r.amount) bits.push(r.amount);
  if (r.moneyIn) bits.push("money in");
  if (r.collects && r.collects !== r.caller) bits.push(r.collects + " collects");
  return `${r.num} ${r.name}${bits.length ? " - " + bits.join(", ") : ""}`;
}

export function listText(rows: Row[], callerName: string | null) {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const k = r.caller || "";
    if (callerName && k !== callerName) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  if (!groups.size) return callerName ? `No names are listed for ${callerName}.` : "The list is empty.";
  const order = [...groups.keys()].sort((a, b) => Number(a === "") - Number(b === ""));
  return order.map((k) => `${k ? k.toUpperCase() : "NO CALLER YET"}:\n${groups.get(k)!.map(rowLine).join("\n")}`).join("\n\n");
}

export function firstMessage(org: any, rows: Row[]) {
  return ascii(`${org.name} call list. Reply here with the number, like:\n` +
    `"called 12"  "12 pledged 5000"  "12 money in"  "I'll collect 12"\n` +
    `Anything you text goes to the whole group. Text "mine" for your names, "list" for all.\n\n` +
    listText(rows, null));
}

function diffRows(before: Row[], after: Row[]) {
  const out: string[] = [];
  const a = new Map(before.map((r) => [r.num, r]));
  const b = new Map(after.map((r) => [r.num, r]));
  for (const [k, n] of b) {
    const o = a.get(k), label = `#${k} ${n.name}`;
    if (!o) { out.push(`Added ${label}${n.caller ? ` (${n.caller} calls)` : ""}`); continue; }
    if (!o.called && n.called) out.push(`${label}: called`);
    if (o.amount !== n.amount && n.amount) out.push(`${label}: ${n.amount}`);
    if (!o.moneyIn && n.moneyIn) out.push(`${label}: money in`);
    if (o.caller !== n.caller && n.caller) out.push(`${label}: now ${n.caller} calls`);
    if (o.collects !== n.collects && n.collects && n.collects !== n.caller) out.push(`${label}: ${n.collects} collects`);
  }
  for (const [k, o] of a) if (!b.has(k)) out.push(`Removed #${k} ${o.name}`);
  return out;
}

// ───────────── Reading a caller's reply ─────────────
export function parseReply(text: string, rows: Row[]) {
  let s = " " + String(text).toLowerCase().replace(/[\u2018\u2019]/g, "'") + " ";
  const r = { rows: [] as Row[], called: false, amount: null as number | null, moneyIn: false, collect: false, noAnswer: false, problem: null as string | null };
  const am = s.match(/\$\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/) ||
    s.match(/\b(?:pledged?|pledging|gave|giving|give|gives|amount|for)\s+\$?(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/) ||
    s.match(/\b(\d+(?:\.\d+)?)\s*(k)\b/) ||
    s.match(/\b(\d{1,3}(?:,\d{3})+|\d{4,})\b/);
  if (am) {
    const n = Number(am[1].replace(/,/g, "")) * (am[2] ? 1000 : 1);
    if (n > 0) r.amount = Math.round(n);
    s = s.replace(am[0], " ");
  }
  r.noAnswer = /\b(no answer|didn'?t answer|not answering|left (?:a )?(?:message|msg)|voicemail|vm|try again|not home|didn'?t reach|couldn'?t reach)\b/.test(s);
  r.called = !r.noAnswer && !s.includes("?") && /\b(called|calld|spoke|spoken|reached|talked|done|got him|got her|pledged?|pledging|gave|giving)\b/.test(s);
  r.moneyIn = /\b(money in|paid|collected|received|got (?:the )?(?:money|check|cheque|cash|payment)|check in|cash in)\b/.test(s);
  r.collect = /\b(i'?ll collect|i will collect|i'?m collecting|im collecting|i'?ll pick (?:it )?up|i will pick (?:it )?up)\b/.test(s);

  const byNum = new Map(rows.map((x) => [x.num, x]));
  const nums: number[] = [];
  // A bare number counts as a list number only in a short text ("12 called"); otherwise it needs a "#"
  // (addresses, tax IDs and zip codes were being read as list numbers).
  const short = s.trim().split(/\s+/).length <= 6;
  for (const m of s.matchAll(short ? /#?\b(\d{1,3})\b/g : /#(\d{1,3})\b/g)) {
    const n = Number(m[1]);
    if (byNum.has(n) && !nums.includes(n)) nums.push(n);
  }
  if (!nums.length) {
    const hits = rows.filter((x) => x.name.length >= 4 && s.includes(x.name.toLowerCase()));
    if (hits.length === 1) nums.push(hits[0].num);
  }
  r.rows = nums.map((n) => byNum.get(n)!);
  const acting = r.called || r.amount !== null || r.moneyIn || r.collect || r.noAnswer;
  if (r.rows.length > 1 && (r.amount !== null || r.collect)) {
    r.problem = 'Got it, but please text one number at a time for amounts or collecting, like "12 pledged 5000".';
  } else if (!r.rows.length && (r.amount !== null || r.moneyIn || r.collect)) {
    r.problem = 'Which name? Please add the number from the list, like "12 pledged 5000". Text "list" to get the list.';
  }
  if (!acting || s.trim().split(/\s+/).length > 30) r.rows = [];   // long messages are chat, not list updates
  return r;
}

const money = (n: number) => "$" + n.toLocaleString("en-US");

/** Applies a parsed reply to the cached list and queues it for the sheet. Returns the confirmation lines. */
async function applyReply(org: any, list: Row[], p: ReturnType<typeof parseReply>, from: { name: string }, text: string) {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" }).format(new Date());
  const done: string[] = [];
  const held: string[] = [];
  for (const row of p.rows) {
    const what: string[] = [];
    const upd: Record<string, unknown> = { org_id: org.id, num: row.num, note: `${day} ${from.name}: ${text}`.slice(0, 500) };
    if (p.called) { row.called = true; upd.called = true; what.push("called"); }
    // Money in a text is never written to the sheet: it is held for Asher to confirm (see text_messages.note).
    if (p.amount !== null) held.push(`#${row.num} ${row.name}: ${money(p.amount)}`);
    if (p.moneyIn) held.push(`#${row.num} ${row.name}: money in`);
    if (p.collect) { row.collects = from.name; upd.collects = from.name; what.push(`${from.name} collects`); }
    if (p.noAnswer) what.push("no answer yet");
    if (what.length || upd.collects) await db.from("text_sheet_updates").insert(upd);
    if (what.length) done.push(`#${row.num} ${row.name}: ${what.join(", ")}`);
  }
  await db.from("text_list").upsert({ org_id: org.id, rows: list, updated_at: new Date().toISOString() });
  return { done, held };
}

// ───────────── Incoming texts (Connext webhook) ─────────────
async function verifySignature(raw: string, header: string | null, secret: string) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((x) => { const i = x.indexOf("="); return [x.slice(0, i).trim(), x.slice(i + 1).trim()]; }));
  const t = Number(parts.t), v1 = String(parts.v1 || "");
  if (!t || Math.abs(Date.now() / 1000 - t) > 300 || !v1) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = toHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${parts.t}.${raw}`)));
  if (want.length !== v1.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ v1.charCodeAt(i);
  return diff === 0;
}

export async function handleConnextWebhook(req: Request, url: URL): Promise<Response> {
  const plain = (s: string, status = 200) => new Response(s, { status });
  const slug = String(url.searchParams.get("org") || "").toLowerCase();
  const { data: org } = await db.from("organizations").select("*").eq("slug", slug).maybeSingle();
  if (!org) return plain("unknown organization", 404);
  const s = await getSecrets(org.id);
  const raw = await req.text();
  if (!s.connext_webhook_secret || !(await verifySignature(raw, req.headers.get("x-connext-signature"), s.connext_webhook_secret))) {
    return plain("bad signature", 401);
  }
  let ev: any;
  try { ev = JSON.parse(raw); } catch { return plain("bad body", 400); }
  if (ev?.type !== "message.received") return plain("ok");
  const d = ev.data || {};
  const phone = phone10(d.from);
  const text = String(d.message ?? "").slice(0, 2000);
  const contacts = await contactsOf(org.id);
  const from = contacts.find((c) => c.phone === phone) || null;
  const { data: row, error } = await db.from("text_messages").insert({
    org_id: org.id, direction: "in", phone: phone || String(d.from || "").slice(0, 30), body: text || "(empty)",
    contact_name: from?.name || cleanName(d.subscriber_name) || null, event_id: String(ev.id || crypto.randomUUID()),
    status: "received", sent_by: from ? "caller" : "unknown",
  }).select("id").maybeSingle();
  if (error) {
    if ((error as any).code === "23505") return plain("ok");   // already have this one
    throw error;
  }
  const work = handleInbound(org, s.connext_api_key, row!.id, from, contacts, text)
    .catch((e) => console.error("[texts]", (e as Error).message));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work); else await work;
  return plain("ok");
}

async function handleInbound(org: any, key: string | undefined, msgId: string, from: any, contacts: any[], text: string) {
  if (!from || !key) return;
  const t = text.trim();
  if (/^(stop|start|unstop|help|join\b.*|unsubscribe|cancel|end|quit)$/i.test(t)) {
    await db.from("text_messages").update({ note: "Keyword, not passed on" }).eq("id", msgId);
    return;
  }
  const cmd = t.toLowerCase();
  const { rows } = await getList(org.id);
  const reply = async (msg: string, sent_by: string) => {
    const error = await blast(key, [from.phone], msg);
    await db.from("text_messages").insert({ org_id: org.id, direction: "out", body: msg, phone: from.phone, contact_name: from.name, recipients: 1, sent_by, status: error ? "failed" : "sent", error });
  };
  const add = parseAdd(t);
  if (add) {
    const r = await addCaller(org, add.name, add.phone, from.name);
    if (!r.added) {
      await reply(ascii(`${r.existing} (${add.phone}) is already in the group.`), "auto");
      await db.from("text_messages").update({ note: "Already in the group" }).eq("id", msgId);
      return;
    }
    const to = [...new Set([...contacts.map((c) => c.phone)])];
    const msg = ascii(`${from.name} added ${add.name} to the group.`);
    const error = await blast(key, to, msg);
    await db.from("text_messages").update({ to_group: true, recipients: to.length, note: `Added ${add.name} to the group`, status: error ? "failed" : "passed on", error }).eq("id", msgId);
    return;
  }
  if (cmd === "list" || cmd === "mine") {
    await reply(ascii(listText(rows, cmd === "mine" ? from.name : null)), "auto");
    await db.from("text_messages").update({ note: `Sent ${from.name} ${cmd === "mine" ? "their names" : "the list"}` }).eq("id", msgId);
    return;
  }
  const p = parseReply(t, rows);
  let done: string[] = [], held: string[] = [];
  // Chat that doesn't name a row is just passed on (no "which name?" replies: they flooded the group's chats).
  if (!p.problem && p.rows.length) ({ done, held } = await applyReply(org, rows, p, from, t));
  if (!held.length && (p.amount !== null || p.moneyIn)) held.push("money mentioned, no row matched");

  const to = contacts.map((c) => c.phone).filter((x) => x !== from.phone);
  if (!to.length) return;
  const out = `${from.name}: ${t}`;   // nothing added by the system
  const error = await blast(key, to, out);
  await db.from("text_messages").update({
    to_group: true, recipients: to.length,
    note: [done.join("; "), held.length ? "MONEY - ASHER TO CONFIRM: " + held.join("; ") : ""].filter(Boolean).join(" | ") || null,
    status: error ? "failed" : "passed on", error,
  }).eq("id", msgId);
}

// ───────────── Sheet bridge (Apps Script) ─────────────
async function bridgeOrg(b: any) {
  const slug = String(b.org || "").toLowerCase();
  const { data: org } = await db.from("organizations").select("*").eq("slug", slug).maybeSingle();
  if (!org) fail(404, "Organization not found");
  const s = await getSecrets(org.id);
  if (!s.texts_sheet_key_hash || !b.key || (await sha256(String(b.key))) !== s.texts_sheet_key_hash) fail(403, "This sheet key is not valid. Make a new one in Admin > Texts.");
  return { org, secrets: s };
}

/** Updates the sheet still has to take in. */
export async function sheetPending(b: any) {
  const { org } = await bridgeOrg(b);
  const { data } = await db.from("text_sheet_updates").select("id, num, called, amount, money_in, collects, note")
    .eq("org_id", org.id).is("applied_at", null).order("id").limit(200);
  const { data: adds } = await db.from("text_caller_adds").select("id, name, phone")
    .eq("org_id", org.id).is("applied_at", null).order("id").limit(200);
  return { updates: data || [], adds: adds || [] };
}

/** The sheet reports what it applied and sends its list and Callers tab. */
export async function sheetSync(b: any) {
  const { org, secrets } = await bridgeOrg(b);
  const applied = (Array.isArray(b.applied) ? b.applied : []).map(Number).filter(Boolean).slice(0, 500);
  if (applied.length) await db.from("text_sheet_updates").update({ applied_at: new Date().toISOString() }).eq("org_id", org.id).in("id", applied);

  const appliedAdds = (Array.isArray(b.applied_adds) ? b.applied_adds : []).map(Number).filter(Boolean).slice(0, 500);
  if (appliedAdds.length) await db.from("text_caller_adds").update({ applied_at: new Date().toISOString() }).eq("org_id", org.id).in("id", appliedAdds);
  const { data: waiting } = await db.from("text_caller_adds").select("phone").eq("org_id", org.id).is("applied_at", null);

  // Callers tab -> contacts (people added by text who aren't in the tab yet stay)
  const seen = new Set<string>();
  const contacts = (Array.isArray(b.contacts) ? b.contacts : []).slice(0, 300).map((c: any) => ({
    org_id: org.id, name: cleanName(c?.name), full_name: cleanName(c?.full_name) || null, phone: phone10(c?.phone),
  })).filter((c: any) => c.name && c.phone && !seen.has(c.phone) && seen.add(c.phone));
  if (Array.isArray(b.contacts)) {
    const keep = [...contacts.map((c: any) => c.phone), ...(waiting || []).map((w: any) => w.phone)];
    let del = db.from("text_contacts").delete().eq("org_id", org.id);
    if (keep.length) del = del.not("phone", "in", `(${keep.join(",")})`);
    await del;
    if (contacts.length) await db.from("text_contacts").upsert(contacts, { onConflict: "org_id,phone" });
  }

  // Call list -> cached copy; tell the group what people changed on the sheet.
  let sent = 0;
  if (Array.isArray(b.rows)) {
    const fresh = cleanRows(b.rows);
    const { data: pend } = await db.from("text_sheet_updates").select("num, called, amount, money_in, collects").eq("org_id", org.id).is("applied_at", null);
    for (const u of pend || []) {          // updates the sheet hasn't taken in yet still count
      const r = fresh.find((x) => x.num === u.num);
      if (!r) continue;
      if (u.called) r.called = true;
      if (u.amount) r.amount = u.amount;
      if (u.money_in) r.moneyIn = true;
      if (u.collects) r.collects = u.collects;
    }
    const before = await getList(org.id);
    // No "List update" until the sheet has sent a real list once (so the first full list isn't texted as changes).
    const changes = before.synced && before.rows.length ? diffRows(before.rows, fresh) : [];
    await db.from("text_list").upsert({ org_id: org.id, rows: fresh, synced_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    if (false && changes.length && secrets.connext_api_key) {   // "List update" texts turned off (Asher, 12/22)
      const to = (await contactsOf(org.id)).map((c) => c.phone);
      if (to.length) {
        const msg = ascii("List update:\n" + changes.join("\n"));
        const error = await blast(secrets.connext_api_key, to, msg);
        await db.from("text_messages").insert({ org_id: org.id, direction: "out", body: msg, to_group: true, recipients: to.length, sent_by: "sheet", status: error ? "failed" : "sent", error });
        sent = changes.length;
      }
    }
  }
  return { ok: true, contacts: contacts.length, changes_sent: sent };
}

// ───────────── Admin pieces ─────────────
export async function textsStatus(org: any) {
  const s = await getSecrets(org.id);
  const [{ data: list }, { count }, { count: pending }] = await Promise.all([
    db.from("text_list").select("synced_at").eq("org_id", org.id).maybeSingle(),
    db.from("text_contacts").select("id", { count: "exact", head: true }).eq("org_id", org.id),
    db.from("text_sheet_updates").select("id", { count: "exact", head: true }).eq("org_id", org.id).is("applied_at", null),
  ]);
  return {
    has_key: !!s.connext_api_key, receiving: !!s.connext_webhook_id, sheet_key: !!s.texts_sheet_key_hash,
    sheet_synced_at: list?.synced_at || null, contacts: count || 0, pending_sheet_updates: pending || 0,
  };
}

/** Points Connext's incoming texts at this site (replacing an earlier hookup). */
export async function textsConnect(org: any) {
  const key = await connextKey(org.id);
  const s = await getSecrets(org.id);
  if (s.connext_webhook_id) {
    try { await cx(key, "DELETE", `/webhooks/${s.connext_webhook_id}`); } catch (e) { console.error("[texts] old webhook", (e as Error).message); }
  }
  const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/texts/connext-webhook?org=${org.slug}`;
  const w = await cx(key, "POST", "/webhooks", { url, events: ["message.received"], description: `${org.name} texts (Ner Media)` });
  if (!w?.id || !w?.secret) fail(502, "Connext did not return the webhook details");
  const { error } = await db.rpc("set_org_secrets", { p_org: org.id, p: { connext_webhook_id: String(w.id), connext_webhook_secret: w.secret } });
  if (error) throw error;
  return { ok: true };
}

export async function textsNewSheetKey(org: any) {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  const key = "nsk_" + Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
  const { error } = await db.rpc("set_org_secrets", { p_org: org.id, p: { texts_sheet_key_hash: await sha256(key) } });
  if (error) throw error;
  return { key };
}

export async function textsSend(org: any, b: any, user: any) {
  const signAs = cleanName(b.sign_as, 40);
  const msg = String(b.message || "").trim();
  const pictures = readPictures(b.pictures);
  const words = signAs && msg ? `${signAs}: ${msg}` : msg;
  if (b.to === "group") {
    const to = (await contactsOf(org.id)).map((c) => c.phone);
    return sendAndRecord(org, to, words, { pictures, to_group: true, sent_by: user.email || "admin" });
  }
  const phone = phone10(b.to);
  if (!phone) fail(400, "Pick who to send to");
  const c = (await contactsOf(org.id)).find((x) => x.phone === phone);
  if (!c) {
    const { data } = await db.from("text_messages").select("id").eq("org_id", org.id).eq("phone", phone).eq("direction", "in").limit(1);
    if (!data?.length) fail(400, "You can only text the group, a caller, or a number that texted in");
  }
  return sendAndRecord(org, [phone], words, { pictures, to_group: false, phone, contact_name: c?.name, sent_by: user.email || "admin" });
}

export async function textsSendList(org: any, user: any) {
  const { rows, synced } = await getList(org.id);
  if (!synced || !rows.length) fail(400, "The sheet hasn't sent its list yet. Set up the sheet bridge first.");
  const to = (await contactsOf(org.id)).map((c) => c.phone);
  return sendAndRecord(org, to, firstMessage(org, rows), { to_group: true, sent_by: user.email || "admin" });
}

export async function textsPreviewList(org: any) {
  const { rows } = await getList(org.id);
  const text = rows.length ? firstMessage(org, rows) : "";
  return { text, parts: text ? splitText(text).length : 0 };
}

export async function textsAddContact(org: any, b: any, user: any) {
  const name = cleanName(b.name, 60);
  const phone = phone10(b.phone);
  if (!name) fail(400, "Type the person's name");
  if (!phone) fail(400, "Type a 10-digit phone number");
  const r = await addCaller(org, name, phone, user.email || "admin");
  if (!r.added) fail(400, `${r.existing} already has that number`);
  return { ok: true };
}

