import { Check, ImagePlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import LivePreview from "./LivePreview";

export const STYLES = [
  { name: "Navy and gold", brand: "#0f172a", accent: "#c5a059", canvas: "#f8f5f0", layout: "photo" },
  { name: "Burgundy", brand: "#4a1220", accent: "#d4af6a", canvas: "#faf6f1", layout: "photo" },
  { name: "Forest", brand: "#12342a", accent: "#c9a85c", canvas: "#f6f5ef", layout: "photo" },
  { name: "Royal blue", brand: "#12306b", accent: "#e0b84f", canvas: "#f5f7fb", layout: "photo" },
  { name: "Charcoal", brand: "#2b2c31", accent: "#b8bac1", canvas: "#f7f7f5", layout: "photo" },
  { name: "White marble", brand: "#232323", accent: "#c9c2b4", canvas: "#fbfaf8", layout: "marble" },
];
const lookOf = (i) => ({ brand: i.brand, accent: i.accent, canvas: i.canvas, layout: i.layout === "marble" ? "marble" : undefined });

function Picture({ src, label, onFile, onRemove, contain }) {
  return (
    <div className="relative">
      <label className="block cursor-pointer rounded-lg border-2 border-dashed border-brand/20 hover:border-brand/50 h-24 overflow-hidden text-center">
        {src ? <img src={src} alt="" className={`w-full h-full ${contain ? "object-contain p-2" : "object-cover"}`} />
          : <span className="h-full flex flex-col items-center justify-center gap-1 text-sm text-brand/70"><ImagePlus className="w-5 h-5" />{label}</span>}
        <input type="file" accept="image/*" className="sr-only" aria-label={label} onChange={(e) => { if (e.target.files[0]) onFile(e.target.files[0]); e.target.value = ""; }} />
      </label>
      {src && onRemove && <button type="button" aria-label={`Remove: ${label}`} onClick={onRemove} className="absolute -top-2 -right-2 bg-white rounded-full shadow p-1"><X className="w-3.5 h-3.5 text-red-600" /></button>}
    </div>
  );
}

const Heading = ({ children }) => <h4 className="font-semibold text-brand mb-2">{children}</h4>;

export default function LookEditor({ org, o, setO, c, setC, upload, onSave, busy }) {
  const theme = o.theme;
  const setTheme = (patch) => setO((x) => ({ ...x, theme: { ...x.theme, ...patch } }));
  const same = (s) => (theme.brand || "#0f172a") === s.brand && (theme.accent || "#c5a059") === s.accent && (theme.layout || "photo") === s.layout;

  // The one-page "classic" home design is set by Ner Media; picking colors must not switch it off.
  const classic = theme.layout === "classic";
  const use = (s) => setTheme({ ...lookOf(s), ...(classic ? { layout: "classic" } : {}) });
  const Swatch = ({ s, onClick }) => (
    <button type="button" onClick={onClick} aria-pressed={same(s)} className={`rounded-lg border p-2 text-left ${same(s) ? "border-brand ring-1 ring-brand" : "border-brand/15 hover:border-brand/40"}`}>
      <span className="flex h-7 rounded overflow-hidden border border-black/5">
        <i className="flex-[3]" style={{ background: s.brand }} /><i className="flex-1" style={{ background: s.accent }} /><i className="flex-[2]" style={{ background: s.canvas }} />
      </span>
      <span className="flex items-center gap-1 text-xs text-brand mt-1">{same(s) && <Check className="w-3 h-3" />}{s.name}</span>
    </button>
  );

  const preview = { ...org, logo_url: o.logo_url, about_text: o.about_text, theme };
  return (
    <div className="grid lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] gap-6 items-start">
      <div className="space-y-5 min-w-0">
        <p className="rounded-lg bg-brand/5 px-3 py-2 text-sm text-brand">
          Want it designed for you? Custom setup is $500. Email{" "}
          <a href="mailto:design@nermediagroup.com?subject=Custom%20setup" className="underline font-medium break-all">design@nermediagroup.com</a>
        </p>

        <div>
          <Heading>Pick a style</Heading>
          <div className="grid grid-cols-3 gap-2">{STYLES.filter((s) => !classic || s.layout === "photo").map((s) => <Swatch key={s.name} s={s} onClick={() => use(s)} />)}</div>
          <details className="mt-2">
            <summary className="text-sm text-brand/70 cursor-pointer">Choose my own colors</summary>
            <div className="flex gap-4 flex-wrap mt-2">
              {[["brand", "Dark color", "#0f172a"], ["accent", "Donate button", "#c5a059"], ["canvas", "Background", "#f8f5f0"]].map(([k, l, d]) => (
                <label key={k} className="text-sm flex items-center gap-2 text-brand"><input type="color" value={theme[k] || d} onChange={(e) => setTheme({ [k]: e.target.value })} />{l}</label>
              ))}
            </div>
          </details>
        </div>

        <div>
          <Heading>Pictures</Heading>
          <div className="grid grid-cols-2 gap-3">
            <Picture label="Add your logo" contain src={o.logo_url} onFile={(f) => upload(f, (url) => setO((x) => ({ ...x, logo_url: url })))} onRemove={() => setO((x) => ({ ...x, logo_url: "" }))} />
            {theme.layout !== "marble" && <Picture label="Add a cover photo" src={theme.hero_image || "/stock/sanctuary.jpg"} onFile={(f) => upload(f, (url) => setTheme({ hero_image: url }))} onRemove={theme.hero_image ? () => setTheme({ hero_image: "" }) : null} />}
          </div>
          <p className="text-xs text-brand/60 mt-1">Click a picture to change it.</p>
          {c && (
            <>
              <p className="text-sm text-brand mt-3 mb-1">Campaign photos (up to 3)</p>
              <div className="grid grid-cols-3 gap-2">
                {c.images.map((src) => <Picture key={src} label="Photo" src={src} onFile={(f) => upload(f, (url) => setC((x) => ({ ...x, images: x.images.map((i) => (i === src ? url : i)) })))} onRemove={() => setC((x) => ({ ...x, images: x.images.filter((i) => i !== src) }))} />)}
                {c.images.length < 3 && <Picture label="Add photo" onFile={(f) => upload(f, (url) => setC((x) => ({ ...x, images: [...x.images, url] })))} />}
              </div>
            </>
          )}
        </div>

        {c ? (
          <div className="space-y-3">
            <Heading>Words</Heading>
            <div><Label>Big headline</Label><Input dir="auto" value={theme.hero_title || ""} placeholder={org.name} onChange={(e) => setTheme({ hero_title: e.target.value || undefined })} /></div>
            <div><Label>About your organization</Label>
              <textarea dir="auto" className="w-full rounded-md border border-input p-2 text-sm mt-1" rows={4} value={o.about_text} onChange={(e) => setO((x) => ({ ...x, about_text: e.target.value }))} placeholder="Who you are and what donations support" /></div>
            <div><Label>One line about this campaign</Label><Input dir="auto" value={c.headline} onChange={(e) => setC({ ...c, headline: e.target.value })} /></div>
            <div className="w-48"><Label>Goal in $ (0 = no goal bar)</Label><Input type="number" min="0" value={c.goal_amount} onChange={(e) => setC({ ...c, goal_amount: e.target.value })} /></div>
          </div>
        ) : <Loader2 className="w-5 h-5 animate-spin text-brand" />}

        <Button size="lg" className="w-full bg-brand hover:bg-brand/90" disabled={!c || busy} onClick={onSave}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save my page"}</Button>
      </div>

      <div className="min-w-0 lg:sticky lg:top-4 order-first lg:order-none">
        {c && <LivePreview org={preview} campaign={{ ...defaultFields, ...c, name: c.name || org.name }} />}
        <p className="text-xs text-brand/60 mt-2 text-center">Changes show here right away. Donors see them after you save.{classic && " Your home page uses our one-page design, so it is laid out differently than this."}</p>
      </div>
    </div>
  );
}
const defaultFields = { type: "regular" };
