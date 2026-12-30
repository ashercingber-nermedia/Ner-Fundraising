// Admin > Teams > Send: one message (with a team's link) to a pasted list of cell numbers and emails.
// Each person gets it on their own: texts from the organization's Connext number, emails through Resend.
import { fail } from "./base.ts";
import { phone10, sendAndRecord } from "./texts.ts";

const MAX_PHONES = 200, MAX_EMAILS = 100;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

async function sendEmails(org: any, to: string[], message: string, replyTo?: string) {
  const key = Deno.env.get("RESEND_API_KEY"), from = Deno.env.get("RECEIPT_FROM_EMAIL");
  if (!key || !from) throw new Error("Email sending is not set up");
  const name = String(org.name).replace(/[<>"\r\n]/g, "");
  const res = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(to.map((x) => ({ from: `${name} <${from}>`, to: [x], subject: name, text: message, ...(replyTo ? { reply_to: replyTo } : {}) }))),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Email provider returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

export async function shareSend(org: any, b: any, user: any) {
  const message = String(b.message || "").trim();
  if (!message) fail(400, "Type a message first");
  if (message.length > 2000) fail(400, "That message is too long");
  const phones = [...new Set(list(b.phones).map(phone10).filter(Boolean))];
  const emails = [...new Set(list(b.emails).map((x) => x.trim().toLowerCase()).filter((x) => EMAIL.test(x)))];
  if (!phones.length && !emails.length) fail(400, "Add at least one cell number or email");
  if (phones.length > MAX_PHONES) fail(400, `Up to ${MAX_PHONES} numbers at a time`);
  if (emails.length > MAX_EMAILS) fail(400, `Up to ${MAX_EMAILS} emails at a time`);

  // Texts and emails are reported separately, so a failure in one doesn't lead to sending the other twice.
  const out = { texts: 0, emails: 0, errors: [] as string[] };
  if (phones.length) {
    try { out.texts = (await sendAndRecord(org, phones, message, { to_group: false, sent_by: user.email || "admin" })).sent; }
    catch (e) { out.errors.push(`Texts: ${(e as Error).message}`); }
  }
  if (emails.length) {
    try { await sendEmails(org, emails, message, user.email); out.emails = emails.length; }
    catch (e) { out.errors.push(`Emails: ${(e as Error).message}`); }
  }
  return out;
}
