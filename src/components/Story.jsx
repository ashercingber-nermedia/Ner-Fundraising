import { useState } from "react";

const phoneSafe = (text) => text.split(/(\(?\d{3}\)?[ -.]?\d{3}-\d{4})/).map((part, k) => (k % 2 ? <span key={k} style={{ whiteSpace: "nowrap" }}>{part}</span> : part));

// Shows the first paragraph in full; the rest opens with Read more.
export default function Story({ text, className = "", id = "story" }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const para = (t, i) => <p key={i} className={/[a-z]/.test(t) ? "" : "shout"}>{phoneSafe(t)}</p>;
  if (paras.length <= 1) return <div className={`story-wrap ${className}`}><div className="story-block">{paras.map(para)}</div></div>;
  return (
    <div className={`story-wrap ${className}`}>
      <div className="story-block">
        {para(paras[0], 0)}
        <div id={id} hidden={!open}>{paras.slice(1).map((t, i) => para(t, i + 1))}</div>
      </div>
      <button type="button" className="story-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>{open ? "Read less" : "Read more"}</button>
    </div>
  );
}
