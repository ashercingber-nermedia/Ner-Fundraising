import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { isUpgraded } from "@/components/Upgrade";
import { useOrg } from "@/lib/org";
import { api } from "@/lib/supabase";
import { readRecipients, shareMessage, shareText } from "@/lib/share";

export async function copyText(text, done) {
  try { await navigator.clipboard.writeText(text); toast.success(done); } catch { window.prompt("Copy this:", text); }
}

// Send, WhatsApp and Copy message for one link (the main page or a team's). Sending comes with the upgraded version.
export default function ShareTools({ link, message, align = "justify-end" }) {
  const { org } = useOrg();
  const id = useId();
  const [to, setTo] = useState(null); // null = Send box closed
  const [busy, setBusy] = useState(false);
  const text = shareText(message ?? shareMessage(org), link);
  const found = readRecipients(to || "");

  const sendNow = async () => {
    const { phones, emails } = found;
    const what = [phones.length && `${phones.length} text${phones.length > 1 ? "s" : ""}`, emails.length && `${emails.length} email${emails.length > 1 ? "s" : ""}`].filter(Boolean).join(" and ");
    if (!window.confirm(`Send ${what} now?`)) return;
    setBusy(true);
    try {
      const r = await api("share_send", { org_id: org.id, message: text, phones, emails }, "texts");
      if (r.texts || r.emails) toast.success(`Sent ${r.texts} texts and ${r.emails} emails`);
      r.errors.forEach((m) => toast.error(m, { duration: 15000 }));
      if (!r.errors.length) setTo(null);
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  };

  return (
    <>
      <div className={`w-full flex gap-1 flex-wrap ${align}`}>
        {isUpgraded(org) && <Button size="sm" className="bg-brand hover:bg-brand/90" onClick={() => setTo(to === null ? "" : null)}>Send</Button>}
        <Button size="sm" variant="outline" asChild><a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a></Button>
        <Button size="sm" variant="outline" onClick={() => copyText(text, "Message copied")}>Copy message</Button>
      </div>
      {to !== null && (
        <div className="w-full space-y-2">
          <Label htmlFor={id}>Cell numbers and emails, one per line</Label>
          <textarea id={id} autoFocus className="w-full h-28 rounded-md border border-input bg-white px-3 py-2 text-sm" value={to} onChange={(e) => setTo(e.target.value)} />
          <p className="text-xs text-brand/60">{found.phones.length} numbers, {found.emails.length} emails. Each person gets it separately. Texts go from your Connext number.</p>
          {found.skipped.length > 0 && <p className="text-xs text-red-600">Not a number or email, will be skipped: {found.skipped.join(", ")}</p>}
          <Button size="sm" className="bg-brand hover:bg-brand/90" disabled={busy || (!found.phones.length && !found.emails.length)} onClick={sendNow}>{busy ? "Sending..." : "Send now"}</Button>
        </div>
      )}
    </>
  );
}
