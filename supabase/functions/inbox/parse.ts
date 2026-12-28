// Reads a forwarded gift email (OJC, Donors Fund, Zelle) into a proposed gift. Anything it can't read stays "other",
// shown in full so the admin can still add it by hand (Gmail's forwarding confirmation code is pulled out too).
export type Parsed = { source: "ojc" | "donors_fund" | "zelle" | "other"; donor_name: string | null; amount: number | null; reference: string | null; memo: string | null; code: string | null };

export function toText(text?: string | null, html?: string | null): string {
  let t = text || "";
  if (!t.trim() && html) {
    t = html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d|table)>/gi, "\n")
      .replace(/<\/t[dh]>/gi, " | ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"');
  }
  return t.replace(/[\u034f\u00ad\u200b-\u200d\ufeff]/g, "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

const money = (s?: string | null) => {
  const m = s?.match(/\$\s?([\d,]+(?:\.\d{1,2})?)/);
  const n = m ? Number(m[1].replace(/,/g, "")) : NaN;
  return n > 0 && n < 10_000_000 ? n : null;
};
const clean = (s?: string | null) => {
  const v = (s || "").replace(/[*|]/g, " ").replace(/\s+/g, " ").trim();
  return v && !/^not shared$/i.test(v) ? v.slice(0, 200) : null;
};
// The value after a label: on the same line ("Label: value", "| Label | | *value* |") or the next line that has text.
function after(t: string, label: RegExp): string | null {
  const lines = t.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(label);
    if (!m) continue;
    // Stop at the next "Label:" on the same line (one-line bank alerts run every field together).
    const rest = clean(lines[i].slice((m.index || 0) + m[0].length).replace(/^\s*[:|]+/, "").split(/\s(?=[A-Z][A-Za-z]+(?: [a-z]+)?:\s)/)[0]);
    if (rest) return rest;
    for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) { const v = clean(lines[j]); if (v) return v; }
  }
  return null;
}

// "Wells Fargo home page MORDECHAI PERLOW" -> "MORDECHAI PERLOW": keep the last words written the same way (all caps, or Capitalized).
function nameRun(s?: string | null) {
  const w = (s || "").trim().split(/\s+/).filter(Boolean);
  if (!w.length) return null;
  const caps = (x: string) => x === x.toUpperCase();
  const style = caps(w[w.length - 1]);
  const out: string[] = [];
  for (let i = w.length - 1; i >= 0 && out.length < 4; i--) {
    if (caps(w[i]) !== style || !/^[A-Z]/.test(w[i])) break;
    out.unshift(w[i]);
  }
  return clean(out.join(" "));
}

export function parseGift(subject: string, body: string, from = ""): Parsed {
  const t = body, all = `${from}\n${subject}\n${t}`;
  const out: Parsed = { source: "other", donor_name: null, amount: null, reference: null, memo: null, code: null };
  if (/forwarding confirmation/i.test(subject) || /confirmation code/i.test(t) && /forward/i.test(t)) {
    out.code = t.match(/confirmation code:?\s*(\d{6,})/i)?.[1] || null;
    return out;
  }
  // Payout summaries (money moving to the bank), not single gifts.
  if (/ach deposit|grant processed|deposit summary|payout/i.test(subject)) return out;

  if (/ojc ?fund|ojcfund\.org/i.test(all) && /recommendation|donation was authorized/i.test(all)) {
    out.source = "ojc";
    const donor = after(t, /\bDonor\b:?/i);
    out.donor_name = donor ? clean(donor.replace(/,?\s*ID:?\s*\d+\s*$/i, "").replace(/\s*\(\d+\)\s*$/, "").replace(/^(Mr|Mrs|Ms|Dr|Rabbi|R)\.?\s+/i, "").replace(/[,;\s]+$/, "")) : null;
    out.amount = money(after(t, /\bAmount\b:?/i));
    out.reference = after(t, /Reference No\.?:?/i);
    out.memo = after(t, /In (honor|memory) of:?/i);
    return out;
  }
  if (/donors'?\s?fund|thedonorsfund/i.test(all) && /donation amount|grant/i.test(t)) {
    out.source = "donors_fund";
    out.amount = money(after(t, /Donation amount:?/i));
    out.donor_name = after(t, /^\s*Name:?/i);
    out.reference = after(t, /Confirmation number:?/i);
    const purpose = after(t, /Purpose:?/i);
    out.memo = purpose && !/where needed most/i.test(purpose) ? purpose : null;
    return out;
  }
  if (/zelle/i.test(all)) {
    out.source = "zelle";
    const sent = t.match(/([A-Za-z][A-Za-z.'\-]*(?: [A-Za-z][A-Za-z.'\-]*){0,4}) sent you (\$\s?[\d,]+(?:\.\d{1,2})?|money)/);
    const recv = t.match(/received (\$\s?[\d,]+(?:\.\d{1,2})?) from ([A-Za-z][A-Za-z.'\-]*(?: [A-Za-z][A-Za-z.'\-]*){0,4})/i);
    out.donor_name = nameRun(sent?.[1] || recv?.[2]) || clean(after(t, /^\s*(From|Sender|Sent by):/i));
    out.amount = money(sent?.[2]) ?? money(recv?.[1]) ?? money(after(t, /^\s*Amount:?/i)) ?? money(t);
    out.memo = after(t, /\b(Memo|Message|Note):/i) || after(t, /^\s*(Memo|Message)\b/i);
    if (out.memo) out.memo = out.memo.split(/\s(?=(We|Your|The money|This)\s)/)[0] || null;
    out.reference = after(t, /Confirmation(?: number| code)?:/i) || after(t, /Transaction (ID|number):?/i);
    if (out.donor_name && /^(you|we|zelle)$/i.test(out.donor_name)) out.donor_name = null;
    return out;
  }
  return out;
}
