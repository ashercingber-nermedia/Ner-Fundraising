import { useState } from "react";

// A longer story: shows the first two lines, then "Read more" opens the rest.
// Paragraphs are separated by a blank line; an all-capitals paragraph shows in bold.
const phoneSafe = (text) => text.split(/(\(?\d{3}\)?[ -.]?\d{3}-\d{4})/).map((part, k) => (k % 2 ? <span key={k} style={{ whiteSpace: "nowrap" }}>{part}</span> : part));

export default function Story({ text, className = "", id = "story" }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  if (text.length <= 220) return <p className={`story-short ${className}`}>{phoneSafe(text)}</p>;
  return (
    <div className={`story-wrap ${className}`}>
      <div id={id} className={`story-block${open ? "" : " closed"}`}>
        {paras.map((t, i) => <p key={i} className={/[a-z]/.test(t) ? "" : "shout"}>{phoneSafe(t)}</p>)}
      </div>
      <button type="button" className="story-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>{open ? "Read less" : "Read more"}</button>
    </div>
  );
}
