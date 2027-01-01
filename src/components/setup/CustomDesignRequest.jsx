import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// Requests go to the screens site's database, so they show in the same Setup Requests tab (nermediagroup.com/admin).
// Both keys below are public ones.
const REQUESTS_URL = "https://bhzcxtujfanyabwaibsl.supabase.co/rest/v1/inquiries";
const REQUESTS_KEY = "sb_publishable_Li6Uh2BvllXNdHGgwlLupQ_yIXCLEow";
const WEB3FORMS_KEY = "9347948c-107c-4771-9dd4-98164a3ba058";

const FIELDS = [
  ["contact_name", "Your name", "text", "name", 200],
  ["shul_name", "Organization name", "text", "organization", 200],
  ["phone", "Phone", "tel", "tel", 50],
  ["email", "Email", "email", "email", 320],
  ["city_state", "City", "text", "address-level2", 200],
];

async function send(data) {
  const r = await fetch(REQUESTS_URL, {
    method: "POST",
    headers: { apikey: REQUESTS_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw new Error("not saved");
  // Email Ner a copy. The request is already saved, so a failure here is ignored.
  fetch("https://api.web3forms.com/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      access_key: WEB3FORMS_KEY,
      subject: `Custom design request: ${data.shul_name}`,
      from_name: "Ner fundraising website",
      replyto: data.email,
      Name: data.contact_name,
      Organization: data.shul_name,
      Phone: data.phone,
      Email: data.email,
      City: data.city_state,
      "What they want": data.installation_notes || "",
      Page: window.location.host,
    }),
  }).catch(() => {});
}

export default function CustomDesignRequest({ org }) {
  const blank = { contact_name: "", shul_name: org?.name || "", phone: "", email: org?.owner_email || "", city_state: "", installation_notes: "" };
  const [form, setForm] = useState(blank);
  const [state, setState] = useState(""); // "", "sending", "sent", "error"
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()]));
    if (FIELDS.some(([k]) => !data[k])) return setState("missing");
    setState("sending");
    try {
      // preferred_design and has_screen are required by the shared requests table
      await send({ ...data, installation_notes: data.installation_notes || null, preferred_design: "Custom fundraising page", has_screen: false, source: `Fundraising site: ${window.location.host}`.slice(0, 300) });
      setState("sent");
    } catch {
      setState("error");
    }
  };

  return (
    <Dialog onOpenChange={(open) => { if (!open && state === "sent") { setForm(blank); setState(""); } }}>
      <p className="rounded-lg bg-brand/5 px-3 py-2 text-sm text-brand">
        Want it designed for you?{" "}
        <DialogTrigger type="button" className="underline font-medium">Click here for custom design</DialogTrigger> ($500)
      </p>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{state === "sent" ? "Request sent" : "Custom design"}</DialogTitle>
          <DialogDescription>
            {state === "sent" ? "Thank you. We will be in touch with you soon." : "Custom setup is $500. Fill this in and we will contact you. Nothing is charged now."}
          </DialogDescription>
        </DialogHeader>
        {state !== "sent" && (
          <form onSubmit={submit} className="space-y-3">
            {FIELDS.map(([k, label, type, auto, max]) => (
              <div key={k}>
                <Label htmlFor={`cd-${k}`}>{label}</Label>
                <Input id={`cd-${k}`} dir="auto" type={type} autoComplete={auto} maxLength={max} required value={form[k]} onChange={(e) => set(k, e.target.value)} />
              </div>
            ))}
            <div>
              <Label htmlFor="cd-notes">What would you like? (optional)</Label>
              <textarea id="cd-notes" dir="auto" rows={4} maxLength={4000} className="w-full rounded-md border border-input p-2 text-sm mt-1" value={form.installation_notes} onChange={(e) => set("installation_notes", e.target.value)} />
            </div>
            {state === "missing" && <p role="alert" className="text-sm text-red-600">Please fill in every box except the last.</p>}
            {state === "error" && <p role="alert" className="text-sm text-red-600">It didn't send. Please try again, or call 732-503-2116.</p>}
            <Button type="submit" className="w-full bg-brand hover:bg-brand/90" disabled={state === "sending"}>
              {state === "sending" ? <Loader2 className="w-4 h-4 animate-spin" /> : "Send request"}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
